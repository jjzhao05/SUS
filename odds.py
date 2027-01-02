import argparse

import numpy as np

from baselines import OUT
from dataset import MAPS, load, mid_round, site_table
from features import CLASSES, NOWHERE
from habits import EXPORT, SIDES, round_id, table, team_names, write
from replays import SPLIT_NAMES


def round_odds(d, r, p, mid, exists):
    rows = slice(d["round_start"][r], d["round_start"][r] + d["round_n"][r])
    label, plant = d["round_label"][r], d["round_plant"][r]
    return {
        "series": str(d["round_series"][r]), "number": int(d["round_number"][r]), "split": SPLIT_NAMES[d["round_split"][r]],
        "attack_site": CLASSES[label] if label != NOWHERE else None,
        "plant_time": round(float(d["round_plant_time"][r]), 1) if plant != NOWHERE else None,
        "odds": {CLASSES[c]: [round(v, 3) + 0.0 for v in p[rows, c].tolist()] for c in range(len(CLASSES)) if c == NOWHERE or exists[c]},
        "mid_round": mid[rows].astype(int).tolist(), "next_site": [CLASSES[c] for c in d["target"][rows]],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", default="transformer_defenders_spots")
    args = parser.parse_args()
    d = load()
    p, mid = np.load(OUT / f"{args.name}_probs.npy").astype(np.float64), mid_round(d)[0]
    names, scheduled = team_names(), {s["series_id"]: s for s in table("val/series.csv")}
    exists = site_table()[1]
    shared = [round_odds(d, r, p, mid, exists[d["round_map"][r]]) for r in range(len(d["round_n"]))]
    for team in np.unique(d["round_teams"]).tolist():
        rows = np.nonzero((d["round_teams"] == team).any(1))[0]
        rows = sorted(rows, key=lambda r: scheduled[str(d["round_series"][r])]["scheduled_start"])
        series, rounds = {}, []
        for r in rows:
            side = int(d["round_teams"][r][1] == team)
            played, other = str(d["round_series"][r]), str(d["round_teams"][r][1 - side])
            series[played] = {"id": played, "event": scheduled[played]["event"], "date": scheduled[played]["scheduled_start"][:10],
                              "opponent": other, "opponent_name": names[played, other], "split": shared[r]["split"]}
            rounds.append({"round": round_id(d, r), "map": MAPS[d["round_map"][r]], "side": SIDES[side],
                           "won": bool(d["round_attack_won"][r]) != bool(side)} | shared[r])
        write(EXPORT / "odds" / f"{team}.json", {"team": team, "name": names[played, team], "model": args.name,
                                                 "series": list(series.values()), "rounds": rounds})
    print(f"{len(shared)} rounds")


if __name__ == "__main__":
    main()
