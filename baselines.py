import argparse
import json

import lightgbm as lgb
import numpy as np

from dataset import (A, D, FAR, MAPS, N_SITES, NEVER, SPLITS, arrivals, at_site, buy_types, load, mid_round, set_toward,
                     site_table)
from features import CLASSES, FOCUS_WEIGHT, MAX_CASTS, MOST, NOWHERE, PARTS, ROOT, SLOTS_PER_SIDE
from history import economy, past_rounds
from landings import smokes
from metrics import evaluate, evaluate_counts, show, show_counts

OUT = ROOT / "data" / "models"
PRIOR_ROUNDS = 10
CAST_SECONDS = 15.0


def map_prior(d):
    xy, exists = site_table()
    counts = np.concatenate([exists, np.ones((len(MAPS), 1))], 1).astype(np.float64)
    on = d["round_split"] == 0
    np.add.at(counts, (d["round_map"][on], d["round_label"][on]), 1)
    return counts / counts.sum(1, keepdims=True)


def tendency(d, prior):
    counts = d["round_past"] + d["round_game_past"] + PRIOR_ROUNDS * prior[d["round_map"]]
    return counts / counts.sum(1, keepdims=True)


def player_tendency(d, prior):
    counts = d["round_player_past"] + PRIOR_ROUNDS * prior[d["round_map"]][:, None]
    return counts / counts.sum(2, keepdims=True)


def recent_casts(d, first, states):
    back = d["n_casts"][states][:, None] - 1 - np.arange(MAX_CASTS)
    return first[:, None] + np.maximum(back, 0), back >= 0


def cast_toward(d):
    sites, exists = site_table()
    m = np.repeat(d["round_map"], d["round_casts"])
    to_site = sites[m] - d["cast_xy"][:, None]
    far = np.linalg.norm(to_site, axis=-1)
    aim = d["cast_aim"] / np.maximum(np.linalg.norm(d["cast_aim"], axis=1, keepdims=True), 1e-6)
    aligned = (to_site * aim[:, None]).sum(-1) > 0.85 * far
    return ((far < 2500) | aligned) & exists[m]


def distances(d, view, rows):
    sites, exists = site_table()
    m = d["round_map"][rows]
    alive = d["health"] > 0
    xy, known = d["xy"], alive
    if view == "defenders":
        xy = np.concatenate([d["seen_xy"][:, A], d["xy"][:, D]], 1)
        known = alive.copy()
        known[:, A] &= d["seen_age"][:, A] < NEVER
    dist = np.linalg.norm(xy[:, :, None] - sites[m][:, None], axis=-1)
    dist = np.where(known[:, :, None] & exists[m][:, None], dist, FAR)
    return dist.astype(np.float32), known


def nearest_site(d, dist, known, prior, rows):
    n = np.maximum(known[:, A].sum(1), 1)[:, None]
    mean = np.where(known[:, A, None], dist[:, A], 0).sum(1) / n
    mean[~site_table()[1][d["round_map"][rows]]] = FAR
    share = np.exp(-(mean - mean.min(1, keepdims=True)) / 2000)
    none = prior[d["round_map"][rows], NOWHERE][:, None]
    return np.concatenate([share / share.sum(1, keepdims=True) * (1 - none), none], 1)


def features(d, view, rows, dist, known, prior, tend, parts=PARTS):
    full = view == "full"
    cols, names = [], []

    def add(name, values):
        values = np.asarray(values, np.float32)
        values = values[:, None] if values.ndim == 1 else values.reshape(len(values), -1)
        cols.append(values)
        names.extend([name] if values.shape[1] == 1 else [f"{name}_{i}" for i in range(values.shape[1])])

    first = d["round_start"][rows]
    index = np.arange(len(rows))
    alive = d["health"] > 0
    add("map", d["round_map"][rows])
    add("time", d["time"])
    add("position_age", d["age"])
    add("round", d["round_number"][rows])
    add("score", d["round_score"][rows])
    sides = (A, D) if full else (D,)
    add("loadout", np.stack([d["round_starts"][rows][:, who, 0].sum(1) for who in sides], 1))
    add("ults", d["round_starts"][rows][:, :, 3].reshape(-1, 2, SLOTS_PER_SIDE).sum(2))
    add("tendency", tend[rows])
    add("game_past", d["round_game_past"][rows])
    add("game_last", d["round_game_last"][rows][:, None] == np.arange(4))
    add("alive", np.stack([alive[:, A].sum(1), alive[:, D].sum(1)], 1))
    add("health", np.stack([d["health"][:, who].sum(1) for who in sides], 1))
    add("casts", np.stack([d["casts"][:, A].sum(1), d["casts"][:, D].sum(1)], 1))
    for side, who in (("att", A), ("def", D)):
        ranked = np.sort(dist[:, who], 1)
        add(f"{side}_dist", ranked)
        add(f"{side}_near", (dist[:, who, :, None] < np.array([1500, 3000, 4500])).sum(1))
        count = np.maximum(known[:, who].sum(1), 1)[:, None]
        mean = np.where(known[:, who, None], dist[:, who], 0).sum(1) / count
        add(f"{side}_mean", mean)
        for steps in (2, 5):
            before = np.maximum(index - steps, first)
            add(f"{side}_mean_change{steps}", mean - mean[before])
    add("known_attackers", known[:, A].sum(1))
    if full:
        sites, exists = site_table()
        m = d["round_map"][rows]
        spike = np.linalg.norm(d["spike_xy"][:, None] - sites[m], axis=-1)
        spike = np.where(exists[m], spike, FAR)
        add("spike_dist", spike)
        add("spike_change", spike - spike[np.maximum(index - 2, first)])
        add("spike_down", d["spike"] < 0)
    else:
        age = np.where(known[:, A, None], d["seen_age"][:, A, None], NEVER)
        add("seen_age", np.sort(np.repeat(age, 1, 2), 1))
        near = dist[:, A].argmin(2)
        add("seen_recently", np.stack([((age[:, :, 0] < 10) & (near == s)).sum(1) for s in range(3)], 1))
    if "utility" in parts:
        cast, real = recent_casts(d, d["round_cast_start"][rows], index)
        cast = np.minimum(cast, len(d["cast_time"]) - 1)
        real &= d["time"][:, None] - d["cast_time"][cast] < CAST_SECONDS
        attack = d["cast_actor"][cast] < SLOTS_PER_SIDE
        toward = cast_toward(d)[cast]
        add("att_casts", (real & attack).sum(1))
        add("def_casts", (real & ~attack).sum(1))
        add("def_toward", (toward & (real & ~attack)[..., None]).sum(1))
        if full:
            add("att_toward", (toward & (real & attack)[..., None]).sum(1))
        elif "visible" in parts:
            add("att_smokes", smokes(d, rows, A))
    if "players" in parts:
        add("player_tendency", player_tendency(d, prior).mean(1)[rows])
    if "buys" in parts:
        buy = buy_types(d)[rows]
        add("buy", buy if full else buy[:, 1])
    if "lulls" in parts:
        sites, exists = site_table()
        m = d["round_map"][rows]
        fight = np.linalg.norm(d["fight_xy"][:, None] - sites[m], axis=-1)
        add("since_fight", d["since_fight"])
        add("fight_dist", np.where(exists[m] & (d["since_fight"] < NEVER)[:, None], fight, FAR))
    if "history" in parts:
        general, where, there = past_rounds(d, view)
        past = np.concatenate([general, where.reshape(*general.shape[:2], -1)], 2)
        add("past", past[:, :2].reshape(len(past), -1)[rows])
        add("past_mean", (past.sum(1) / np.maximum(there.sum(1), 1)[:, None])[rows])
    if "economy" in parts:
        add("economy", economy(d, view)[rows])
    return np.concatenate(cols, 1), names


def train(x, names, y, split, mid, focus, seed=0):
    params = dict(objective="multiclass", num_class=4, learning_rate=0.05, num_leaves=63, min_child_samples=400,
                  feature_fraction=0.5, bagging_fraction=0.5, bagging_freq=1, lambda_l2=5.0,
                  verbosity=-1, seed=seed)
    fit, val = split == 0, split == 1
    weight = np.where(mid, FOCUS_WEIGHT if focus else 1.0, 1.0)
    data = lgb.Dataset(x[fit], y[fit], weight=weight[fit], feature_name=names, categorical_feature=["map"])
    return lgb.train(params, data, 600, valid_sets=[lgb.Dataset(x[val & mid], y[val & mid], reference=data)],
                     callbacks=[lgb.early_stopping(30, verbose=False)])


def inputs(d, view, parts=PARTS):
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    prior = map_prior(d)
    dist, known = distances(d, view, rows)
    return features(d, view, rows, dist, known, prior, tendency(d, prior), parts)


def gbm(d, view, parts=PARTS, seed=0, prepared=None):
    x, names = prepared or inputs(d, view, parts)
    split = np.repeat(d["round_split"], d["round_n"])
    model = train(x, names, d["target"], split, mid_round(d)[0], "focus" in parts, seed)
    return model, model.predict(x)


def gbm_counts(d, x, names, focus):
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    counts, real = arrivals(d, rows)
    mid, odds, models = mid_round(d)[0], np.zeros((len(rows), N_SITES, MOST + 1)), []
    for s in range(N_SITES):
        on = real[:, s]
        models.append(train(x[on], names, counts[on, s], d["round_split"][rows][on], mid[on], focus))
        odds[:, s] = models[-1].predict(x)
    return models, odds


def usual_counts(d, rows):
    counts, real = arrivals(d, rows)
    m, alive = d["round_map"][rows], (d["health"][:, A] > 0).sum(1)
    clock = np.minimum(d["time"] // 10, 9).astype(int)
    table = np.full((len(MAPS), SLOTS_PER_SIDE + 1, 10, N_SITES, MOST + 1), 0.1)
    for s in range(N_SITES):
        on = real[:, s] & (d["round_split"][rows] == 0)
        np.add.at(table, (m[on], alive[on], clock[on], s, counts[on, s]), 1)
    return (table / table.sum(-1, keepdims=True))[m, alive, clock]


def same_counts(d, rows):
    near = at_site(d, d["xy"][:, A], d["health"][:, A] > 0, rows)[1].sum(1)
    return np.where(np.minimum(near, MOST)[..., None] == np.arange(MOST + 1), 0.85, 0.05)


def scores(d, prob, rows, split):
    on = d["round_split"][rows] == list(SPLITS).index(split)
    held, site, _ = set_toward(d, rows)
    turning = held & (d["target"] != NOWHERE) & (site != d["target"])
    return evaluate(prob[on], d["time"][on], d["target"][on].astype(int), d["until"][on], d["round_map"][rows[on]],
                    *(x[on] for x in mid_round(d)), turning[on])


def count_scores(d, odds, rows, split):
    counts, real = arrivals(d, rows)
    on = (d["round_split"][rows] == list(SPLITS).index(split)) & mid_round(d)[0]
    return evaluate_counts(odds[on], counts[on], real[on])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--view", choices=["full", "defenders"], nargs="+", default=["full", "defenders"])
    parser.add_argument("--without", choices=[p for p in PARTS if p not in ("sites", "paths", "hiding")], nargs="+", default=[])
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)

    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    prior = map_prior(d)
    probs = {"map prior": prior[d["round_map"][rows]], "team tendency": tendency(d, prior)[rows]}
    if "full" in args.view:
        probs["nearest site"] = nearest_site(d, *distances(d, "full", rows), prior, rows)
    counts = {"usual": usual_counts(d, rows), "same as now": same_counts(d, rows)}
    parts = [p for p in PARTS if p not in args.without]
    for view in args.view:
        x, names = inputs(d, view, parts)
        model, probs[f"GBM {view}"] = gbm(d, view, parts, prepared=(x, names))
        model.save_model(OUT / f"gbm_{view}.txt")
        np.save(OUT / f"gbm_{view}_probs.npy", probs[f"GBM {view}"].astype(np.float32))
        gain = sorted(zip(model.feature_importance("gain"), model.feature_name()), reverse=True)[:12]
        models, counts[f"GBM {view}"] = gbm_counts(d, x, names, "focus" in parts)
        for name, each in zip(CLASSES, models):
            each.save_model(OUT / f"gbm_{view}_count_{name}.txt")
        np.save(OUT / f"gbm_{view}_counts.npy", counts[f"GBM {view}"].astype(np.float32))
        print(f"GBM {view}: {model.best_iteration} trees, top features {[n for _, n in gain]}", flush=True)

    results = {split: {m: scores(d, p, rows, split) for m, p in probs.items()} for split in ("val", "test")}
    for split, table in results.items():
        print(f"\n{split}")
        show(table)
        print(f"\nattackers on each site in 10 s, mid-round, {split}")
        table["counts"] = {name: count_scores(d, odds, rows, split) for name, odds in counts.items()}
        show_counts(table["counts"])
    (OUT / "baselines.json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
