import argparse
import json

import numpy as np

from baselines import OUT, inputs
from dataset import A, D, FAR, MAPS, N_SITES, load, mid_round, rotations, site_table
from features import CLASSES, PARTS
from stacks import features, ranking, setup_table, train

FIGHT_SECONDS = 10.0
MOVERS = {"defenders": A, "full": A, "attackers": D}


def simple_guess(d, rows, moves, sure):
    sites, exists = site_table()
    m = d["round_map"][rows]
    gap = np.where(exists[m], np.linalg.norm(d["fight_xy"][:, None] - sites[m], axis=-1), FAR)
    fight = np.where(d["since_fight"] <= FIGHT_SECONDS, gap.argmin(1), N_SITES)
    clock = np.minimum(d["time"] // 20, 4).astype(int)
    total, n = np.full((len(MAPS), N_SITES + 1, 5, N_SITES), 1.0), np.full((len(MAPS), N_SITES + 1, 5, N_SITES), 10.0)
    on = (d["round_split"][rows] == 0) & mid_round(d)[0]
    for s in range(N_SITES):
        i = on & sure[:, s]
        np.add.at(total, (m[i], fight[i], clock[i], s), moves[i, s])
        np.add.at(n, (m[i], fight[i], clock[i], s), 1)
    return (total / n)[m, fight, clock]


def rotation_scores(d, rows, view, odds, split):
    moves, sure = rotations(d, rows, MOVERS[view])
    mid, parts = mid_round(d)[0] & sure.any(1), d["round_split"][rows]
    odds = np.where(sure, odds, 0)
    chance, moving = odds.max(1), (moves & sure).any(1)
    level = np.quantile(chance[mid & (parts == 1)], 1 - moving[mid & (parts == 1)].mean())
    on = mid & (parts == split)
    alarm = chance >= level
    rounds, held = np.unique(rows[on]), np.zeros(len(d["round_n"]), bool)
    had, warned = held.copy(), held.copy()
    had[rows[on & moving]] = True
    held[rows[on & alarm]] = True
    warned[rows[on & alarm & moving]] = True
    still = rounds[~had[rounds]]
    p, y = np.clip(odds[on][sure[on]], 1e-6, 1 - 1e-6), moves[on][sure[on]]
    return {"moments": int(on.sum()), "moments before a rotation": float(moving[on].mean()),
            "average precision": ranking(chance[on], moving[on]), "log loss": float(-np.log(np.where(y, p, 1 - p)).mean()),
            "alarms that were right": float(moving[on & alarm].mean()), "moments caught": float(alarm[on & moving].mean()),
            "rounds with one, warned in time": float(warned[rounds[had[rounds]]].mean()),
            "rounds without one, false alarm": float(held[still].mean()),
            "right site when they rotate": float(moves[np.arange(len(rows)), odds.argmax(1)][on & moving].mean())}


def rotation_report(d, rows, view, odds):
    results = {}
    who = "attackers" if MOVERS[view] == A else "defenders"
    for split, name in ((1, "val"), (2, "test")):
        results[name] = {k: rotation_scores(d, rows, view, o, split) for k, o in odds.items()}
        print(f"\n{who} rotating in the next 20 s, mid-round, {view} view, {name}")
        print(f"{'':38s}" + "".join(f"{k:>24s}" for k in odds))
        for row in next(iter(results[name].values())):
            print(f"{row:38s}" + "".join(f"{x[row]:>24.3f}" for x in results[name].values()))
    return results


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--view", choices=list(MOVERS), nargs="+", default=list(MOVERS))
    parser.add_argument("--without", choices=["visible"], nargs="+", default=[])
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    parts = [p for p in PARTS if p not in args.without]
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    split, mid, results = d["round_split"][rows], mid_round(d)[0], {}
    for view in args.view:
        moves, sure = rotations(d, rows, MOVERS[view])
        odds = np.zeros(moves.shape, np.float32)
        if view == "attackers":
            t = setup_table(d, rows)
            state, site, names = features(d, rows, t["usual"], t["needed"], t["team"], t["player"], t["dist"], t["near"], parts)
            i, s = np.nonzero(sure)
            x = np.concatenate([state[i], site[i, s]], 1)
            model = train(x, moves[i, s], names, split[i], mid[i], 2)
            model.save_model(OUT / "rotations_attackers.txt")
            odds[i, s] = model.predict(x)
        else:
            x, names = inputs(d, view, parts)
            for s in range(N_SITES):
                on = sure[:, s]
                model = train(x[on], moves[on, s], names, split[on], mid[on], 2)
                model.save_model(OUT / f"rotations_{view}_{CLASSES[s]}.txt")
                odds[on, s] = model.predict(x[on])
        gain = sorted(zip(model.feature_importance("gain"), model.feature_name()), reverse=True)[:12]
        print(f"{view}: top features {[n for _, n in gain]}", flush=True)
        np.save(OUT / f"rotations_{view}_probs.npy", odds)
        results[view] = rotation_report(d, rows, view, {"map, clock, last fight": simple_guess(d, rows, moves, sure), "LightGBM": odds})
    (OUT / "rotations.json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
