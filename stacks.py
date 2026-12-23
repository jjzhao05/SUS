import argparse
import json

import lightgbm as lgb
import numpy as np

from baselines import OUT
from dataset import A, D, FAR, MAPS, N_SITES, NEVER, at_site, buy_types, load, mid_round, setups, site_table
from features import FOCUS_WEIGHT, MOST, PARTS, SLOTS_PER_SIDE
from history import economy, past_rounds
from landings import smokes

STACK_FROM = 2
SEEN_SECONDS = 15.0
HISTORY = 5


def habits(d, rows, near, use):
    alive = d["health"][:, D] > 0
    R = len(d["round_n"])
    at, lived = np.zeros((R, SLOTS_PER_SIDE, N_SITES)), np.zeros((R, SLOTS_PER_SIDE))
    np.add.at(at, rows[use], near[use])
    np.add.at(lived, rows[use], alive[use])
    at /= np.maximum(lived, 1)[..., None]
    lived = (lived > 0).astype(float)

    m, train = d["round_map"], d["round_split"] == 0
    usual = np.zeros((len(MAPS), N_SITES))
    for i in range(len(MAPS)):
        usual[i] = at[train & (m == i)].sum((0, 1)) / max(lived[train & (m == i)].sum(), 1)

    team, player = usual[m].copy(), np.repeat(usual[m][:, None], SLOTS_PER_SIDE, 1)
    past, series = {}, d["round_series"]
    for group in np.split(np.arange(R), np.nonzero(series[1:] != series[:-1])[0] + 1):
        for r in group:
            total, n = past.get((d["round_teams"][r][1], m[r]), (0, 0))
            team[r] = (total + HISTORY * SLOTS_PER_SIDE * usual[m[r]]) / (n + HISTORY * SLOTS_PER_SIDE)
            for i, p in enumerate(d["round_players"][r][D]):
                total, n = past.get((p, m[r], "player"), (0, 0))
                player[r, i] = (total + HISTORY * team[r]) / (n + HISTORY)
        for r in group:
            keys = [((d["round_teams"][r][1], m[r]), at[r].sum(0), lived[r].sum())]
            keys += [((p, m[r], "player"), at[r, i], lived[r, i]) for i, p in enumerate(d["round_players"][r][D])]
            for key, a, n in keys:
                total, count = past.get(key, (0, 0))
                past[key] = total + a, count + n
    return team, player


def seen_this_game(d, seen):
    last = d["round_start"] + d["round_n"] - 1
    found = seen[last].sum(1)
    out, so_far = np.zeros((len(last), N_SITES)), {}
    for r in range(len(last)):
        key = d["round_game"][r], d["round_teams"][r][1]
        out[r] = so_far.get(key, 0)
        so_far[key] = out[r] + found[r]
    return out


def count_odds(p):
    odds = np.zeros((*p.shape[:1], N_SITES, SLOTS_PER_SIDE + 1))
    odds[..., 0] = 1
    for i in range(p.shape[1]):
        q = p[:, i, :, None]
        odds = odds * (1 - q) + np.concatenate([np.zeros_like(q), odds[..., :-1]], -1) * q
    return np.concatenate([odds[..., :MOST], odds[..., MOST:].sum(-1, keepdims=True)], -1)


def usual_setup(d, rows, counts, use):
    exists = site_table()[1]
    m, alive = d["round_map"][rows], (d["health"][:, D] > 0).sum(1)
    on = use & (d["round_split"][rows] == 0)
    total, n = np.zeros((len(MAPS), SLOTS_PER_SIDE + 1, N_SITES)), np.zeros((len(MAPS), SLOTS_PER_SIDE + 1, 1))
    np.add.at(total, (m[on], alive[on]), counts[on])
    np.add.at(n, (m[on], alive[on]), 1)
    for i in np.nonzero(n.sum((1, 2)) == 0)[0]:
        alike = exists.sum(1) == exists[i].sum()
        total[i], n[i] = total[alike].sum(0), n[alike].sum(0)
    return (total / np.maximum(n, 1))[m, alive]


def find_stacks(counts, usual, real):
    needed = np.maximum(STACK_FROM, np.ceil(usual + 1))
    short = (counts < usual) & real
    elsewhere = (short[:, None] & ~np.eye(N_SITES, dtype=bool)).any(2)
    return needed, (counts >= needed) & elsewhere & real


def stack_odds(odds, needed):
    return (odds * (np.arange(MOST + 1) >= needed[..., None])).sum(-1)


def usual_odds(d, rows, counts, use):
    m, alive = d["round_map"][rows], (d["health"][:, D] > 0).sum(1)
    table = np.full((len(MAPS), SLOTS_PER_SIDE + 1, N_SITES, MOST + 1), 0.1)
    on = use & (d["round_split"][rows] == 0)
    for s in range(N_SITES):
        np.add.at(table, (m[on], alive[on], s, counts[on, s]), 1)
    return (table / table.sum(-1, keepdims=True))[m, alive]


def features(d, rows, usual, needed, team, player, dist, near, parts=PARTS):
    sites, exists = site_table()
    m = d["round_map"][rows]
    index, first = np.arange(len(rows)), d["round_start"][rows]
    alive = d["health"] > 0
    state, site, names = [], [], [[], []]

    def add(name, values, per_site=False):
        values = np.asarray(values, np.float32)
        values = values.reshape(len(rows), N_SITES, -1) if per_site else values.reshape(len(rows), -1)
        (site if per_site else state).append(values)
        n = values.shape[-1]
        names[per_site].extend([name] if n == 1 else [f"{name}_{i}" for i in range(n)])

    def to_site(xy, there):
        gap = np.linalg.norm(xy[:, None] - sites[m], axis=-1)
        return np.where(exists[m] & there[:, None], gap, FAR)

    def versus(name, values):
        others = np.where(np.eye(N_SITES, dtype=bool)[None], -np.inf, np.where(exists[m], values, -np.inf)[:, None])
        add(name, values, True)
        add(f"{name}_elsewhere", others.max(2), True)

    add("map", m)
    add("time", d["time"])
    add("round", d["round_number"][rows])
    add("score", d["round_score"][rows])
    add("alive", np.stack([alive[:, A].sum(1), alive[:, D].sum(1)], 1))
    add("att_health", d["health"][:, A].sum(1))
    add("att_buy", buy_types(d)[rows, 0])
    add("ults", d["round_starts"][:, :, 3].reshape(-1, 2, SLOTS_PER_SIDE).sum(2)[rows])
    add("att_casts", d["casts"][:, A].sum(1))
    add("since_fight", d["since_fight"])
    add("killed", d["killed"])
    add("spike_down", d["spike"] < 0)

    att, _ = at_site(d, d["xy"][:, A], alive[:, A], rows)
    mean = np.where(alive[:, A, None], att, 0).sum(1) / np.maximum(alive[:, A].sum(1), 1)[:, None]
    ranked = np.sort(att, 1)
    age = np.where(alive[:, D], d["seen_age"][:, D], NEVER)
    met = d["seen_age"][:, D] < NEVER
    living, dead = near & alive[:, D, None], near & ~alive[:, D, None]
    unseen = alive[:, D] & ~met
    add("unseen", unseen.sum(1))
    versus("att_mean", -mean)
    versus("att_near", (att < 3000).sum(1))
    versus("att_nearest", -ranked[:, 0])
    versus("mean_change", mean[np.maximum(index - 3, first)] - mean)
    versus("seen_now", (living & (age < SEEN_SECONDS)[..., None]).sum(1))
    versus("seen_ever", living.sum(1))
    versus("died", dead.sum(1))
    versus("last_seen", -np.where(living, age[..., None], NEVER).min(1))
    versus("usual", usual[..., 1:] @ np.arange(1, MOST + 1))
    add("needed", needed, True)
    versus("team", team[rows] * alive[:, D].sum(1)[:, None])
    versus("players", (player[rows] * alive[:, D, None]).sum(1))
    versus("players_unseen", (player[rows] * unseen[..., None]).sum(1))
    versus("fight", -to_site(d["fight_xy"], d["since_fight"] < NEVER))
    versus("seen_this_game", seen_this_game(d, near)[rows])
    versus("game_hits", d["round_game_past"][rows, :N_SITES])
    add("last_hit", d["round_game_last"][rows][:, None] == np.arange(N_SITES), True)
    add("att_dist", ranked.transpose(0, 2, 1), True)
    add("seen_dist", np.sort(np.where(alive[:, D, None] & met[..., None], dist, FAR), 1).transpose(0, 2, 1), True)
    add("spike_dist", to_site(d["spike_xy"], np.ones(len(rows), bool)), True)
    general, where, there = past_rounds(d, "attackers")
    add("past", general[:, :2].reshape(len(general), -1)[rows])
    add("past_mean", (general.sum(1) / np.maximum(there.sum(1), 1)[:, None])[rows])
    add("economy", economy(d, "attackers")[rows])
    by_site = where.transpose(0, 2, 1, 3)
    add("past_site", np.concatenate([by_site[:, :, :2].reshape(len(general), N_SITES, -1), by_site.sum(2)], 2)[rows], True)
    if "visible" in parts:
        add("def_smokes", smokes(d, rows, D), True)
    add("site", np.repeat(np.arange(N_SITES)[None], len(rows), 0), True)
    return np.concatenate(state, 1), np.concatenate(site, 2), names[0] + names[1]


def train(x, y, names, split, mid, classes, seed=0):
    params = dict(learning_rate=0.05, num_leaves=63, min_child_samples=400, feature_fraction=0.5, bagging_fraction=0.5,
                  bagging_freq=1, lambda_l2=5.0, verbosity=-1, seed=seed)
    params |= dict(objective="multiclass", num_class=classes) if classes > 2 else dict(objective="binary")
    fit, val = split == 0, (split == 1) & mid
    data = lgb.Dataset(x[fit], y[fit], weight=np.where(mid[fit], FOCUS_WEIGHT, 1.0), feature_name=names,
                       categorical_feature=[n for n in ("map", "site") if n in names])
    return lgb.train(params, data, 600, valid_sets=[lgb.Dataset(x[val], y[val], reference=data)],
                     callbacks=[lgb.early_stopping(30, verbose=False)])


def ranking(score, truth):
    order = np.argsort(-score, kind="stable")
    hits = truth[order]
    return float((np.cumsum(hits) / np.arange(1, len(hits) + 1))[hits].mean())


def evaluate(odds, call, counts, stacked, real, on):
    odds, call, counts, stacked, real = odds[on], np.where(real, call, 0)[on], counts[on], stacked[on], real[on]
    p, y = odds[real], counts[real]
    expected = np.where(real, odds @ np.arange(MOST + 1), np.inf)
    truth = np.where(real, counts, 99)
    fewest = truth == truth.min(1, keepdims=True)
    differ = ~(fewest | ~real).all(1)
    pick = expected.argmin(1)
    best, sure = call.argmax(1), call.max(1) >= 0.5
    right = stacked[np.arange(len(best)), best]
    return {
        "states": int(on.sum()),
        "count right": float((p.argmax(1) == y).mean()),
        "count log loss": float(-np.log(np.clip(p[np.arange(len(y)), y], 1e-6, None)).mean()),
        "weakest site right": float(fewest[np.arange(len(pick)), pick][differ].mean()),
        "states with a stack": float(stacked.any(1).mean()),
        "stack average precision": ranking(call[real], stacked[real]),
        "stack calls right": float(right[sure].mean()) if sure.any() else float("nan"),
        "stacks found": float((right & sure).sum() / max(stacked.any(1).sum(), 1)),
        "stack odds off by": float(np.mean([abs((call[real][g] - stacked[real][g]).sum()) for g in
                                            np.array_split(np.argsort(call[real]), 10)]) * 10 / real.sum()),
    }


def setup_table(d, rows):
    real = site_table()[1][d["round_map"][rows]]
    mid = mid_round(d)[0]
    truth, known = setups(d, rows)
    counts = truth.sum(1)
    needed, stacked = find_stacks(counts, usual_setup(d, rows, counts, known & mid), real)
    counts = np.minimum(counts, MOST)
    team, player = habits(d, rows, truth, known & mid)
    dist, near = at_site(d, d["seen_xy"][:, D], d["seen_age"][:, D] < NEVER, rows)
    return {"real": real, "known": known, "counts": counts, "needed": needed, "stacked": stacked, "team": team,
            "player": player, "usual": usual_odds(d, rows, counts, known & mid), "dist": dist, "near": near}


def report(d, rows, t, odds, calls, path):
    mid, opens, quiet = mid_round(d)
    split, three = d["round_split"][rows], t["real"].all(1)
    groups = {"mid-round": mid, "mid-round, as it starts": opens, "mid-round, quiet moments": quiet,
              "mid-round, two-site maps": mid & ~three, "mid-round, three-site maps": mid & three,
              "mid-round, all five alive": mid & (d["health"][:, D] > 0).all(1)}
    results = {}
    for n, name in ((1, "val"), (2, "test")):
        results[name] = {}
        for group, on in groups.items():
            table = {k: evaluate(o, calls[k], t["counts"], t["stacked"], t["real"], on & t["known"] & (split == n))
                     for k, o in odds.items()}
            results[name][group] = table
            print(f"\n{name}, {group:32s}" + "".join(f"{k:>22s}" for k in table))
            for row in table[next(iter(table))]:
                print(f"{row:38s}" + "".join(f"{x[row]:>22.3f}" for x in table.values()))
    path.write_text(json.dumps(results, indent=1))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--without", choices=["visible"], nargs="+", default=[])
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    split, mid = d["round_split"][rows], mid_round(d)[0]
    t = setup_table(d, rows)
    known, player, near = t["known"], t["player"], t["near"]

    alive = d["health"][:, D] > 0
    recent = (d["seen_age"][:, D] < SEEN_SECONDS)[..., None]
    placed = np.where(recent, np.where(near, 0.9, 0.05), player[rows])
    odds = {"usual setup": t["usual"], "player habits": count_odds(player[rows] * alive[..., None]),
            "last seen": count_odds(placed * alive[..., None])}
    calls = {name: stack_odds(o, t["needed"]) for name, o in odds.items()}

    state, site, names = features(d, rows, t["usual"], t["needed"], t["team"], player, t["dist"], near,
                                  [p for p in PARTS if p not in args.without])
    i, s = np.nonzero(t["real"] & known[:, None])
    x = np.concatenate([state[i], site[i, s]], 1)
    odds["model"], calls["model"] = np.zeros_like(t["usual"]), np.zeros(t["real"].shape)
    for name, y, out, classes in (("setups", t["counts"], odds["model"], MOST + 1), ("stacks", t["stacked"], calls["model"], 2)):
        model = train(x, y[i, s], names, split[i], mid[i], classes)
        out[i, s] = model.predict(x)
        model.save_model(OUT / f"{name}.txt")
        gain = sorted(zip(model.feature_importance("gain"), model.feature_name()), reverse=True)[:12]
        print(f"{name}: {model.best_iteration} trees, top features {[n for _, n in gain]}", flush=True)
    np.savez_compressed(OUT / "stacks_probs.npz", counts=odds["model"].astype(np.float32), stacks=calls["model"].astype(np.float32))
    print(f"mid-round moments with a trusted setup: {known[mid].mean():.0%}")
    report(d, rows, t, odds, calls, OUT / "stacks.json")


if __name__ == "__main__":
    main()
