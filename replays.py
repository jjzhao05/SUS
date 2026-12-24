import argparse
from math import factorial

import numpy as np
import torch

from baselines import OUT
from dataset import MAPS, NEVER
from features import CLASSES, NOWHERE, SLOTS_PER_SIDE
from habits import SAMPLES, player_names, point, round_id, table, team_names, write
from signals import WORDS, donors, run
from transformer import MODELS, States

TOP = 5
CHUNK = 256


def explain(net, s, r, count, seed):
    n = len(WORDS)
    subsets = ((np.arange(2 ** n)[:, None] >> np.arange(n)) & 1).astype(bool)
    size = subsets.sum(1)
    weight = np.array([factorial(k) * factorial(n - k - 1) / factorial(n) for k in range(n)])
    value = np.zeros((2 ** n, s.n[r], len(CLASSES)))
    for other in donors(s, np.array([r]), count, seed)[:, 0]:
        for k in range(0, 2 ** n, CHUNK):
            part = subsets[k:k + CHUNK]
            p = run(net, s, np.full(len(part), r), np.full(len(part), other), torch.from_numpy(~part))
            value[k:k + CHUNK] += p.reshape(len(part), s.n[r], -1) / count
    signs = np.zeros((n, s.n[r], len(CLASSES)))
    for i in range(n):
        without = np.nonzero(~subsets[:, i])[0]
        signs[i] = (weight[size[without]][:, None, None] * (value[without + 2 ** i] - value[without])).sum(0)
    full = run(net, s, np.array([r]))
    assert np.allclose(value[0] + signs.sum(0), full, atol=3e-3)
    return value[0], signs, full


def odds(p, real):
    return {CLASSES[c]: round(float(p[c]), 3) + 0.0 for c in real}


def snapshot(d, i, usual, signs, full, mid, real):
    seen = d["seen_age"][i, :SLOTS_PER_SIDE]
    order = np.argsort(-np.abs(signs[:, real]).max(1))
    carrier, until = int(d["spike"][i]), float(d["until"][i])
    return {
        "t": int(d["time"][i]), "position_age": round(float(d["age"][i]), 1), "xy": [point(xy) for xy in d["xy"][i]],
        "health": [int(h) for h in d["health"][i]], "spike_carrier": carrier if carrier >= 0 else None, "spike_xy": point(d["spike_xy"][i]),
        "last_seen": [point(d["seen_xy"][i, p]) + [round(float(seen[p]), 1)] if seen[p] < NEVER else None for p in range(SLOTS_PER_SIDE)],
        "mid_round": bool(mid), "odds": odds(full, real), "usual_odds": odds(usual, real),
        "reasons": [{"sign": WORDS[g], "change": odds(signs[g], real)} for g in order[:TOP]],
        "next_site": CLASSES[d["target"][i]], "seconds_until": round(until, 1) if np.isfinite(until) else None,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("rounds", nargs="+", help="like 2938621_haven_25")
    parser.add_argument("--name", default="transformer_defenders_both")
    parser.add_argument("--donors", type=int, default=8, help="other rounds each reason is measured against")
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    s = States("defenders")
    d, mid = s.d, s.mid.numpy()
    net = MODELS[args.name.split("_")[0]](**s.sizes, setup=False)
    net.load_state_dict(torch.load(OUT / f"{args.name}.pt", map_location="cpu"))
    net.eval()
    names, people = team_names(), player_names()
    scheduled = {row["series_id"]: row for row in table("val/series.csv")}
    ids = {round_id(d, r): r for r in np.nonzero(np.isin(d["round_series"], [x.split("_")[0] for x in args.rounds]))[0]}
    for name in args.rounds:
        r = ids[name]
        series, sides = str(d["round_series"][r]), [str(t) for t in d["round_teams"][r]]
        usual, signs, full = explain(net, s, r, args.donors, args.seed)
        real = [c for c in range(len(CLASSES)) if c == NOWHERE or s.exists[r, c]]
        states = range(d["round_start"][r], d["round_start"][r] + d["round_n"][r])
        label, plant = int(d["round_label"][r]), int(d["round_plant"][r])
        write(SAMPLES / "rounds" / f"{name}.json", {
            "round": name, "series": series, "event": scheduled[series]["event"], "date": scheduled[series]["scheduled_start"][:10],
            "map": MAPS[d["round_map"][r]], "number": int(d["round_number"][r]), "model": args.name, "split": ["train", "val", "test"][d["round_split"][r]],
            "attack": {"team": sides[0], "name": names[series, sides[0]]}, "defense": {"team": sides[1], "name": names[series, sides[1]]},
            "score": [int(v) for v in d["round_score"][r]], "attack_won": bool(d["round_attack_won"][r]),
            "attack_site": CLASSES[label] if label != NOWHERE else None,
            "plant_time": round(float(d["round_plant_time"][r]), 1) if plant != NOWHERE else None,
            "players": [{"id": str(p), "name": people[str(p)], "agent": str(a), "side": "attack" if k < SLOTS_PER_SIDE else "defense"}
                        for k, (p, a) in enumerate(zip(d["round_players"][r], d["round_agents"][r]))],
            "snapshots": [snapshot(d, i, usual[t], signs[:, t], full[t], mid[i], real) for t, i in enumerate(states)]})


if __name__ == "__main__":
    main()
