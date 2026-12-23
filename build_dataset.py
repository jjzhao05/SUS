"""GRID event feeds -> data/processed/{series_id}.npz, one file per series.

Every file holds a `rounds` table (one row per live round) and flat `step` arrays;
rounds' start/n_steps slice the steps. Positions stay in game units (cm). Rounds that
GRID rolls back are dropped, and only series GRID marks valid are read.

Usage:
    python build_dataset.py                 # everything, skips series already built
    python build_dataset.py --limit 20      # quick check
    python build_dataset.py --overwrite     # after changing features.py
"""

import argparse
import csv
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime

import numpy as np
import orjson
import zstandard

from features import CAST_FEATURES, DATA_DIR, K, N_SLOTS, OFF_MAP, PROCESSED_DIR, START_FEATURES

KIND_OF = {
    "player-used-ability": "ability",
    "player-damaged-player": "damage",
    "player-killed-player": "kill",
    "player-completed-captureUltimateOrb": "orb",
}


def current_game(event):
    games = [g for g in (event.get("seriesState") or {}).get("games", []) if not g.get("finished")]
    return games[-1] if games else None


NO_CAST = (np.nan,) * len(CAST_FEATURES)  # any other event, or a cast the supplement does not have


def load_casts(series_id):
    """{GRID event id: caster x, y and aim x, y} from the ability supplement.

    Positions are interpolated between the movement samples around the cast (0.2 s apart, 1 s
    in VCT Americas 2025). If those are too far apart, the sample nearest the cast is used.
    """
    path = DATA_DIR / "val-ability-supplements" / f"{series_id}.jsonl.zst"
    casts = {}
    if not path.exists():
        return casts
    with zstandard.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            cast = orjson.loads(line)
            state = cast["interpolated"]
            if cast["quality"] == "gap_exceeded":
                state = min((cast["frame_before"], cast["frame_after"]), key=lambda s: abs(s["offset_ms"]))
            if cast["in_grid"] and state and on_map(state["position"]):
                xy, aim = state["position"], state["view"]
                casts[cast["grid_event_id"]] = (xy["x"], xy["y"], aim["x"], aim["y"])
    return casts


def on_map(xy):
    return abs(xy["x"]) < OFF_MAP and abs(xy["y"]) < OFF_MAP


class Round:
    """One live round, from the end of freeze time to the plant or the end of the round."""

    def __init__(self, game, when):
        teams = {t["side"]: t for t in game["teams"]}
        self.game_id, self.start = game["id"], when
        self.map, self.patch = game["map"]["name"], game["titleVersion"]["name"]
        self.number = game["segments"][-1]["sequenceNumber"]
        sides = [teams["attacker"], teams["defender"]]
        self.teams = [t["id"] for t in sides]
        self.score = [t["score"] for t in sides]
        players = [p for t in sides for p in t["players"][:5]]
        self.valid = len(players) == N_SLOTS and all(len(t["players"]) == 5 for t in sides)
        self.slot = {p["id"]: i for i, p in enumerate(players)}
        self.players = [p["id"] for p in players]
        self.agents = [(p.get("character") or {}).get("name", "") for p in players]
        self.starts = np.zeros((len(players), len(START_FEATURES)), np.float32)
        self.spike = -1
        for i, p in enumerate(players):
            ult = any(a.get("ready") and a["id"] in ULTIMATES for a in p.get("abilities", []))
            self.starts[i] = [p.get("loadoutValue", 0), p.get("money", 0), p.get("currentArmor", 0), ult]
            if any(item["id"] == "spike" for item in p["inventory"]["items"]):
                self.spike = i
        self.health = np.array([p.get("currentHealth", 100) for p in players], np.float32)
        self.xy = np.full((len(players), 2), np.nan, np.float32)
        self.steps = []
        self.plant_time, self.plant_xy, self.planter, self.winner = np.nan, (np.nan, np.nan), -1, ""

    def update(self, event, game):
        for team in (game or {}).get("teams", []):
            for p in team.get("players", []):
                if p.get("position") and p["id"] in self.slot and on_map(p["position"]):
                    self.xy[self.slot[p["id"]]] = p["position"]["x"], p["position"]["y"]
        for end in (event["actor"], event["target"]):
            state = ((end.get("state") or {}).get("game") or {}) if end["type"] == "player" else {}
            if "currentHealth" in state and end["id"] in self.slot:
                # The feed misses healing, so the living can seem to have no health left.
                self.health[self.slot[end["id"]]] = max(state["currentHealth"], 1) if state.get("alive", True) else 0

    def add(self, when, kind, actor, target, name, cast=NO_CAST):
        self.steps.append(((when - self.start).total_seconds(), K[kind], actor, target, name,
                           self.spike, self.xy.copy(), self.health.copy(), cast))


ULTIMATES = set()  # ability ids seen in the ULTIMATE slot, filled from the ability supplements


def load_ultimates():
    """The feed does not say which ability is the ultimate; the ability supplement does."""
    found = set()
    paths = sorted((DATA_DIR / "val-ability-supplements").glob("*.jsonl.zst"))
    for path in paths[::8]:
        with zstandard.open(path, "rt", encoding="utf-8") as f:
            for line in f:
                cast = orjson.loads(line)
                if cast["slot"] == "ULTIMATE" and cast["ability"]:
                    found.add(cast["ability"])
    return found


def init_worker(ultimates):
    ULTIMATES.update(ultimates)


def parse(path, casts=None):
    """All finished rounds of a feed, in order, without the ones GRID rolled back. casts: see load_casts."""
    rounds, live, casts = {}, None, casts or {}
    session = 0
    with zstandard.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            envelope = orjson.loads(line)
            when = datetime.fromisoformat(envelope["occurredAt"])
            for event in envelope["events"]:
                kind, actor, target = event["type"], event["actor"], event["target"]
                if kind == "grid-started-feed":
                    session, live = session + 1, None
                elif kind == "series-!started-game":
                    rounds = {key: r for key, r in rounds.items() if key[1] != target["id"]}
                    live = None
                elif kind in ("game-!started-round", "round-!ended-freezetime"):
                    if live is not None:
                        rounds.pop((session, live.game_id, live.number), None)
                    live = None
                elif kind == "round-ended-freezetime":
                    live = Round(current_game(event), when)
                    live.update(event, current_game(event))
                    live.add(when, "freeze_end", -1, -1, "")
                    rounds[session, live.game_id, live.number] = live
                elif live is not None:
                    live.update(event, current_game(event))
                    a, b = live.slot.get(actor["id"], -1), live.slot.get(target["id"], -1)
                    if kind == "team-won-round":
                        live.winner = actor["id"]
                        live = None
                    elif not np.isnan(live.plant_time):
                        pass  # after the plant only the winner still matters
                    elif kind == "player-completed-plantBomb":
                        live.plant_time = (when - live.start).total_seconds()
                        live.plant_xy, live.planter = tuple(live.xy[a]), a
                    elif kind in KIND_OF:
                        live.add(when, KIND_OF[kind], a, b, target["id"] if kind == "player-used-ability" else "",
                                 casts.get(event["id"], NO_CAST))
                    elif kind.endswith("-item") and target["id"] == "spike":
                        live.spike = a if kind == "player-pickedUp-item" else -1
                        live.add(when, "spike_pickup" if live.spike >= 0 else "spike_drop", a, -1, "")
                    elif kind.startswith("player-") and "!" not in kind and "item" not in kind:
                        live.add(when, "other", a, b, "")
    return [r for r in rounds.values() if r.winner and r.valid]


def build(series_id, scheduled, event_name):
    rounds = parse(DATA_DIR / "val" / f"events_{series_id}_grid.jsonl.zst", load_casts(series_id))
    if not rounds:
        return 0
    n_steps = np.array([len(r.steps) for r in rounds])
    steps = [s for r in rounds for s in r.steps]
    np.savez_compressed(
        PROCESSED_DIR / f"{series_id}.npz",
        series_id=series_id, scheduled=scheduled, event=event_name,
        start=np.concatenate([[0], np.cumsum(n_steps)[:-1]]), n_steps=n_steps,
        game_id=np.array([r.game_id for r in rounds]), map=np.array([r.map for r in rounds]),
        patch=np.array([r.patch for r in rounds]), number=np.array([r.number for r in rounds]),
        teams=np.array([r.teams for r in rounds]), score=np.array([r.score for r in rounds]),
        players=np.array([r.players for r in rounds]), agents=np.array([r.agents for r in rounds]),
        starts=np.stack([r.starts for r in rounds]),
        plant_time=np.array([r.plant_time for r in rounds], np.float32),
        plant_xy=np.array([r.plant_xy for r in rounds], np.float32),
        attack_won=np.array([r.winner == r.teams[0] for r in rounds]),
        step_time=np.array([s[0] for s in steps], np.float32), step_kind=np.array([s[1] for s in steps], np.int8),
        step_actor=np.array([s[2] for s in steps], np.int8), step_target=np.array([s[3] for s in steps], np.int8),
        step_name=np.array([s[4] for s in steps]), step_spike=np.array([s[5] for s in steps], np.int8),
        step_xy=np.stack([s[6] for s in steps]), step_health=np.stack([s[7] for s in steps]).astype(np.int16),
        step_cast=np.array([s[8] for s in steps], np.float32),
    )
    return len(rounds)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--limit", type=int, help="only the first N series")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--overwrite", action="store_true", help="rebuild series that already have an .npz")
    args = parser.parse_args()

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    with open(DATA_DIR / "meta" / "games.csv", newline="", encoding="utf-8") as f:
        valid = {g["series_id"] for g in csv.DictReader(f) if g["title"] == "val" and g["session_valid"] == "True"}
    with open(DATA_DIR / "val" / "series.csv", newline="", encoding="utf-8") as f:
        series = [s for s in csv.DictReader(f) if s["series_id"] in valid][: args.limit]
    todo = [s for s in series if args.overwrite or not (PROCESSED_DIR / f"{s['series_id']}.npz").exists()]
    print(f"{len(series)} valid series, {len(todo)} to build", flush=True)

    start, total = time.perf_counter(), 0
    with ProcessPoolExecutor(args.workers, initializer=init_worker, initargs=(load_ultimates(),)) as pool:
        jobs = {pool.submit(build, s["series_id"], s["scheduled_start"], s["event"]): s["series_id"] for s in todo}
        for n, job in enumerate(as_completed(jobs), 1):
            try:
                total += job.result()
            except Exception as error:
                raise RuntimeError(f"series {jobs[job]} failed") from error
            if n % 100 == 0 or n == len(jobs):
                print(f"{n}/{len(jobs)} series, {total} rounds, {time.perf_counter() - start:.0f}s", flush=True)


if __name__ == "__main__":
    main()
