import argparse
import csv
import json
from datetime import datetime

import numpy as np
import orjson
import zstandard

from build_dataset import current_game
from dataset import MAPS, load
from features import CLASSES, DATA_DIR, NOWHERE, ROOT, SITE_XY, SLOTS_PER_SIDE
from landings import landings

SAMPLES = ROOT / "data" / "samples"
SIDES = ["attack", "defense"]
FRESH_SECONDS = 2.0
SAME_SHOT = 0.1


def table(name):
    with open(DATA_DIR / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def team_names():
    names = {}
    for g in table("meta/games.csv"):
        if g["title"] == "val":
            names |= {(g["series_id"], g[f"team{i}_id"]): g[f"team{i}_name"] for i in (1, 2)}
    return names


def player_names():
    return {p["player_id"]: p["name"] for p in table("meta/players.csv") if p["title"] == "val"}


def round_id(d, r):
    return f"{d['round_series'][r]}_{MAPS[d['round_map'][r]]}_{d['round_number'][r]}"


def point(xy):
    return [int(round(float(v))) for v in xy]


def holds(player):
    return any(i["id"] == "operator" for i in (player.get("inventory") or {}).get("items", []))


def read_operators(series_id):
    rounds, bounds, live = {}, {}, None
    with zstandard.open(DATA_DIR / "val" / f"events_{series_id}_grid.jsonl.zst", "rt", encoding="utf-8") as f:
        for line in f:
            envelope = orjson.loads(line)
            for event in envelope["events"]:
                kind, actor, target = event["type"], event["actor"], event["target"]
                if kind == "round-ended-freezetime":
                    game = current_game(event)
                    start = datetime.fromisoformat(envelope["occurredAt"])
                    live = {"start": [p["id"] for t in game["teams"] for p in t["players"] if holds(p)], "shots": []}
                    rounds[game["id"], game["segments"][-1]["sequenceNumber"]] = live
                    bounds[game["map"]["name"]] = game["map"].get("bounds")
                elif kind in ("game-!started-round", "round-!ended-freezetime", "team-won-round"):
                    live = None
                elif live is not None and kind in ("player-damaged-player", "player-killed-player"):
                    change = (actor.get("stateDelta") or {}).get("round") or {}
                    killed = kind == "player-killed-player"
                    used = change.get("weaponKills") or {} if killed else [s["source"]["name"] for s in change.get("damageDealtSources") or []]
                    if "operator" not in used:
                        continue
                    t = (datetime.fromisoformat(envelope["occurredAt"]) - start).total_seconds()
                    xy = ((actor.get("state") or {}).get("game") or {}).get("position")
                    same = [s for s in live["shots"] if s["target"] == target["id"] and abs(s["t"] - t) < SAME_SHOT]
                    if same:
                        same[0]["kill"] |= killed
                    elif xy:
                        live["shots"].append({"player": actor["id"], "t": t, "xy": point((xy["x"], xy["y"])), "target": target["id"], "kill": killed})
    return rounds, bounds


def operators(d, r, side, found, base):
    slots = range(side * SLOTS_PER_SIDE, (side + 1) * SLOTS_PER_SIDE)
    states = np.arange(d["round_start"][r], d["round_start"][r] + d["round_n"][r])
    end = d["round_plant_time"][r] if d["round_plant_time"][r] == d["round_plant_time"][r] else np.inf
    out = []
    for p in slots:
        player = str(d["round_players"][r][p])
        shots = [{k: v for k, v in s.items() if k != "player"} | {"t": round(s["t"], 1)}
                 for s in found["shots"] if s["player"] == player and s["t"] < end]
        bought = player in found["start"]
        if not bought and not shots:
            continue
        on = states[(d["health"][states, p] > 0) & (d["age"][states] <= FRESH_SECONDS)] if bought else []
        out.append(base | {"player": player, "agent": str(d["round_agents"][r][p]), "had_at_start": bought,
                           "positions": [[int(d["time"][i])] + point(d["xy"][i, p]) for i in on], "shots": shots})
    return out


def abilities(d, r, side, spots, shown, base):
    first = d["round_cast_start"][r]
    out = []
    for c in range(first, first + d["round_casts"][r]):
        p = d["cast_actor"][c]
        if p // SLOTS_PER_SIDE != side:
            continue
        aim = d["cast_aim"][c]
        out.append(base | {
            "player": str(d["round_players"][r][p]), "agent": str(d["round_agents"][r][p]), "ability": str(d["cast_name"][c]),
            "t": round(float(d["cast_time"][c]), 1), "cast_xy": point(d["cast_xy"][c]),
            "aim": [round(float(v), 3) for v in aim] if aim.any() else None,
            "landing_estimate_xy": point(spots[c]) if shown[c] else None})
    return out


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(content, separators=(",", ":")), encoding="utf-8")
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size / 1e3:.0f} KB")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("team", help="team id from meta/teams.csv")
    parser.add_argument("series", nargs="+")
    args = parser.parse_args()
    d = load()
    spots, shown = landings(d)
    names, people = team_names(), player_names()
    scheduled = {s["series_id"]: s for s in table("val/series.csv")}
    out = {"team": args.team, "name": "", "series": [], "players": {}, "rounds": [], "abilities": [], "operators": []}
    maps = {}
    for series in args.series:
        rows = np.nonzero((d["round_series"] == series) & (d["round_teams"] == args.team).any(1))[0]
        if not len(rows):
            parser.error(f"team {args.team} has no rounds in series {series}")
        found, bounds = read_operators(series)
        maps |= bounds
        other = str(next(t for t in d["round_teams"][rows[0]] if t != args.team))
        out["name"] = names[series, args.team]
        out["series"].append({"id": series, "event": scheduled[series]["event"], "date": scheduled[series]["scheduled_start"][:10],
                              "opponent": other, "opponent_name": names[series, other]})
        for r in rows:
            side = int(d["round_teams"][r][1] == args.team)
            base = {"round": round_id(d, r), "map": MAPS[d["round_map"][r]], "side": SIDES[side]}
            label, plant = d["round_label"][r], d["round_plant"][r]
            out["rounds"].append(base | {
                "series": series, "number": int(d["round_number"][r]), "won": bool(d["round_attack_won"][r]) != bool(side),
                "attack_site": CLASSES[label] if label != NOWHERE else None, "planted": bool(plant != NOWHERE),
                "seconds": int(d["round_n"][r]) * 2})
            slots = range(side * SLOTS_PER_SIDE, (side + 1) * SLOTS_PER_SIDE)
            out["players"] |= {str(d["round_players"][r][p]): people[str(d["round_players"][r][p])] for p in slots}
            out["abilities"] += abilities(d, r, side, spots, shown, base)
            out["operators"] += operators(d, r, side, found[str(d["round_game"][r]), int(d["round_number"][r])], base)
    write(SAMPLES / "habits" / f"{args.team}.json", out)
    write(SAMPLES / "maps.json", {m: {"sites": dict(zip(CLASSES, SITE_XY[m])), "bounds": bounds} for m, bounds in sorted(maps.items())})
    print(f"{out['name']}: {len(out['rounds'])} rounds, {len(out['abilities'])} casts, {len(out['operators'])} operator entries, "
          f"{sum(len(o['shots']) for o in out['operators'])} operator hits")


if __name__ == "__main__":
    main()
