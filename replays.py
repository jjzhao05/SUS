import argparse

import numpy as np
import torch

from baselines import OUT
from dataset import MAPS, NEVER, SPLITS
from features import CLASSES, NOWHERE, SLOTS_PER_SIDE
from habits import EXPORT, SAMPLES, player_names, point, round_id, table, team_names, write
from signals import WORDS, donors, run
from transformer import MODELS, States

TOP = 5
MOMENTS = 5
SPLIT_NAMES = list(SPLITS)


def explain(net, s, r, count, seed):
    n, steps = len(WORDS), s.n[r]
    others, g = donors(s, np.array([r]), count, seed)[:, 0], np.random.default_rng(seed)
    orders = np.array([o for _ in others for one in [g.permutation(n)] for o in (one, one[::-1])])
    rank = np.argsort(orders, 1)
    swapped = (rank[:, None] >= np.arange(n)[:, None]).reshape(-1, n)
    p = run(net, s, np.full(len(swapped), r), np.repeat(others, 2 * n), torch.from_numpy(swapped))
    full = run(net, s, np.array([r]))
    p = p.reshape(len(orders), n, steps, -1)
    gain = np.diff(np.concatenate([p, np.broadcast_to(full, (len(orders), 1, *full.shape))], 1), axis=1)
    signs = np.zeros((n, steps, len(CLASSES)))
    np.add.at(signs, orders, gain / len(orders))
    return p[:, 0].mean(0), signs, full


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
        "changes": {CLASSES[c]: [round(float(v), 4) + 0.0 for v in signs[:, c]] for c in real},
        "next_site": CLASSES[d["target"][i]], "seconds_until": round(until, 1) if np.isfinite(until) else None,
    }


def picks(d, mid, count):
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    enough = np.bincount(rows[mid], minlength=len(d["round_n"])) >= MOMENTS
    chosen = {}
    for team in np.unique(d["round_teams"]):
        own = np.nonzero((d["round_teams"][:, 0] == team) & enough)[0]
        own = own[d["round_split"][own] == d["round_split"][own].max(initial=0)][::-1]
        turn = [np.sum(d["round_map"][own[:k]] == d["round_map"][r]) for k, r in enumerate(own)]
        chosen[str(team)] = own[np.argsort(turn, kind="stable")][:count].tolist()
    return chosen


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("rounds", nargs="*", help="like 2938621_haven_25")
    parser.add_argument("--name", default="transformer_defenders_spots")
    parser.add_argument("--donors", type=int, default=32, help="other rounds each reason is measured against")
    parser.add_argument("--per-team", type=int, default=0, help="latest attack rounds for every team, into data/export")
    parser.add_argument("--part", type=int, nargs=2, default=(0, 1), metavar=("I", "N"), help="only do every Nth round, starting at I")
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    s = States("defenders")
    d, mid = s.d, s.mid.numpy()
    net = MODELS[args.name.split("_")[0]](**s.sizes, setup=False)
    net.load_state_dict(torch.load(OUT / f"{args.name}.pt", map_location="cpu"))
    net.eval()
    names, people = team_names(), player_names()
    scheduled = {row["series_id"]: row for row in table("val/series.csv")}
    folder = EXPORT if args.per_team else SAMPLES
    ids = {round_id(d, r): r for r in range(len(d["round_n"]))}
    todo = [ids[name] for name in args.rounds]
    if args.per_team:
        chosen = picks(d, mid, args.per_team)
        todo = [r for each in chosen.values() for r in each]
        if args.part[0] == 0:
            write(folder / "rounds.json", {team: [{"round": round_id(d, r), "map": MAPS[d["round_map"][r]], "split": SPLIT_NAMES[d["round_split"][r]]}
                                                  for r in each] for team, each in chosen.items()})
    for r in todo[args.part[0]::args.part[1]]:
        name = round_id(d, r)
        path = folder / "rounds" / f"{name}.json"
        if args.per_team and path.exists() and '"signs"' in path.read_text(encoding="utf-8"):
            continue
        series, sides = str(d["round_series"][r]), [str(t) for t in d["round_teams"][r]]
        usual, signs, full = explain(net, s, r, args.donors, args.seed)
        real = [c for c in range(len(CLASSES)) if c == NOWHERE or s.exists[r, c]]
        states = range(d["round_start"][r], d["round_start"][r] + d["round_n"][r])
        label, plant = int(d["round_label"][r]), int(d["round_plant"][r])
        write(path, {
            "round": name, "series": series, "event": scheduled[series]["event"], "date": scheduled[series]["scheduled_start"][:10],
            "map": MAPS[d["round_map"][r]], "number": int(d["round_number"][r]), "model": args.name, "split": SPLIT_NAMES[d["round_split"][r]],
            "attack": {"team": sides[0], "name": names[series, sides[0]]}, "defense": {"team": sides[1], "name": names[series, sides[1]]},
            "score": [int(v) for v in d["round_score"][r]], "attack_won": bool(d["round_attack_won"][r]),
            "attack_site": CLASSES[label] if label != NOWHERE else None,
            "plant_time": round(float(d["round_plant_time"][r]), 1) if plant != NOWHERE else None,
            "players": [{"id": str(p), "name": people[str(p)], "agent": str(a), "side": "attack" if k < SLOTS_PER_SIDE else "defense"}
                        for k, (p, a) in enumerate(zip(d["round_players"][r], d["round_agents"][r]))],
            "signs": WORDS,
            "snapshots": [snapshot(d, i, usual[t], signs[:, t], full[t], mid[i], real) for t, i in enumerate(states)]})
        print(name, flush=True)


if __name__ == "__main__":
    main()
