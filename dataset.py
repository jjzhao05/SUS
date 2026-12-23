"""data/processed/ -> game states every 2 s, with the site the round ends up at as the label.

A state at time t only uses events up to t, and a round contributes states until the
plant (or its end). Two views of the same state:

    full        all ten positions, as an observer sees them
    defenders   an attacker's position is only known from the last time they traded damage
                with a defender; their health, guns, buy and the spike carrier are unknown, and an
                attacker's ability cast is heard but not placed

The feed has no line of sight, so the defenders' view leaves out attackers who were seen
or heard without a hit. A real defense usually knows more than this.

Series are split by date: the model is trained on older matches and tested on the latest.
"""

import numpy as np

from features import (BUYS, COMMIT_DISTANCE, ECO_BELOW, FULL_FROM, K, N_SLOTS, N_STEPS, NO_PLANT, PISTOL_ROUNDS,
                      PROCESSED_DIR, QUIET_SECONDS, ROOT, SITE_XY, SLOTS_PER_SIDE, STEP_SECONDS)

CACHE = ROOT / "data" / "states.npz"
SPLITS = {"train": 0.75, "val": 0.10, "test": 0.15}  # shares of the series, oldest first
MAPS = sorted(SITE_XY)
NEVER = 200.0  # age in seconds of a position nobody has seen yet


def round_states(z, r):
    """The states and the ability casts of round r of one processed file, or None if it has none."""
    rows = slice(z["start"][r], z["start"][r] + z["n_steps"][r])
    times = np.maximum.accumulate(z["step_time"][rows])  # a few envelopes arrive slightly out of order
    end = z["plant_time"][r] if not np.isnan(z["plant_time"][r]) else times[-1]
    query = np.arange(N_STEPS) * STEP_SECONDS
    query = query[query < end]
    if len(query) == 0:
        return None
    at = np.searchsorted(times, query, side="right") - 1  # last event at or before each query time

    xy, kind = z["step_xy"][rows], z["step_kind"][rows]
    actor, target, spike = z["step_actor"][rows], z["step_target"][rows], z["step_spike"][rows]
    n = len(times)

    # Positions only change when GRID samples them; most damage events repeat the previous ones.
    moved = np.ones(n, bool)
    moved[1:] = (xy[1:] != xy[:-1]).any((1, 2))
    sampled = np.maximum.accumulate(np.where(moved, times, 0))

    fight = np.isin(kind, (K["damage"], K["kill"])) & (actor >= 0) & (target >= 0)
    fight &= (actor < SLOTS_PER_SIDE) != (target < SLOTS_PER_SIDE)
    seen = np.zeros((n, N_SLOTS), bool)
    seen[np.nonzero(fight)[0], actor[fight]] = True
    seen[np.nonzero(fight)[0], target[fight]] = True
    last = np.maximum.accumulate(np.where(seen, np.arange(n)[:, None], -1))  # last step each player was seen at
    seen_xy = np.where((last >= 0)[..., None], xy[last, np.arange(N_SLOTS)], 0)
    seen_time = np.where(last >= 0, times[last], -np.inf)

    # The last trade of damage between the teams: when, and the point halfway between the two players.
    fights = np.nonzero(fight)[0]
    halfway = (xy[fights, actor[fights]] + xy[fights, target[fights]]) / 2
    latest = np.searchsorted(times[fights], query, side="right") - 1
    fought = latest >= 0
    since_fight, fight_xy = np.full(len(query), NEVER), np.zeros((len(query), 2), np.float32)
    since_fight[fought] = query[fought] - times[fights][latest[fought]]
    fight_xy[fought] = halfway[latest[fought]]
    killed = np.maximum.accumulate(fight & (kind == K["kill"]))

    casts = np.zeros((n, N_SLOTS), np.int16)
    cast = (kind == K["ability"]) & (actor >= 0)
    casts[np.nonzero(cast)[0], actor[cast]] = 1
    casts = casts.cumsum(0)

    # A dropped spike lies where its last carrier was when they lost it.
    spike_xy, spot = np.zeros((n, 2), np.float32), np.zeros(2, np.float32)
    for i in range(n):
        carrier = spike[i] if spike[i] >= 0 else (actor[i] if kind[i] == K["spike_drop"] else -1)
        if carrier >= 0:
            spot = xy[i, carrier]
        spike_xy[i] = spot

    # Casts before the last state, oldest first. A state at t has seen the first n_casts of them.
    is_cast = cast & (times <= query[-1])
    where = z["step_cast"][rows][is_cast]
    where = np.where(np.isnan(where), 0, where)
    table = {
        "cast_time": times[is_cast], "cast_actor": actor[is_cast], "cast_name": z["step_name"][rows][is_cast],
        "cast_xy": np.where((where == 0).all(1)[:, None], xy[is_cast, actor[is_cast]], where[:, :2]),
        "cast_aim": where[:, 2:],
    }
    return {
        "n_casts": np.searchsorted(times[is_cast], query, side="right"),
        "time": query, "xy": xy[at], "health": z["step_health"][rows][at], "age": query - sampled[at],
        "seen_xy": seen_xy[at], "seen_age": np.minimum(query[:, None] - seen_time[at], NEVER),
        "casts": casts[at], "spike": spike[at], "spike_xy": spike_xy[at],
        "since_fight": since_fight, "fight_xy": fight_xy, "killed": killed[at],
    }, table


def build():
    files = [np.load(path) for path in PROCESSED_DIR.glob("*.npz")]
    files.sort(key=lambda z: (str(z["scheduled"]), str(z["series_id"])))
    shares = np.cumsum(list(SPLITS.values()))
    states, casts, rounds = {}, {}, {}
    past = {}  # (team or player, map) -> plants per site of the rounds they attacked in earlier series

    def add(table, row):
        for key, value in row.items():
            table.setdefault(key, []).append(value)

    for i, z in enumerate(files):
        z = {k: z[k] for k in z.files}
        split = int(np.searchsorted(shares, (i + 0.5) / len(files)))
        new, game = [], {}  # this series' plants; (game, team) -> plants per site so far and the last label
        for r in np.argsort(z["number"], kind="stable"):
            name, team = str(z["map"][r]), str(z["teams"][r][0])
            sites = np.array(SITE_XY[name])
            planted = not np.isnan(z["plant_time"][r])
            label = int(np.linalg.norm(sites - z["plant_xy"][r], axis=1).argmin()) if planted else NO_PLANT
            so_far = game.setdefault((str(z["game_id"][r]), team), [np.zeros(4), -1])
            found = round_states(z, r)
            attackers = [str(p) for p in z["players"][r][:SLOTS_PER_SIDE]]
            if found is not None:
                s, table = found
                add(states, s)
                add(casts, table)
                add(rounds, {
                    "n": len(s["time"]), "casts": len(table["cast_time"]), "label": label, "map": MAPS.index(name), "split": split,
                    "series": str(z["series_id"]), "game": str(z["game_id"][r]), "event": str(z["event"]), "number": int(z["number"][r]),
                    "score": z["score"][r], "starts": z["starts"][r], "agents": z["agents"][r],
                    "plant_time": float(z["plant_time"][r]), "past": past.get((team, name), np.zeros(4)).copy(),
                    "player_past": np.array([past.get(("player", p, name), np.zeros(4)) for p in attackers]),
                    "game_past": so_far[0].copy(), "game_last": so_far[1],
                })
            so_far[0][label] += 1
            so_far[1] = label
            new.append(((team, name), label))
            new.extend((("player", p, name), label) for p in attackers)
        for key, label in new:
            past.setdefault(key, np.zeros(4))[label] += 1

    out = {k: np.concatenate(v) for k, v in (states | casts).items()}
    out |= {f"round_{k}": np.array(v) for k, v in rounds.items()}
    out["round_start"] = np.concatenate([[0], np.cumsum(out["round_n"])[:-1]])
    out["round_cast_start"] = np.concatenate([[0], np.cumsum(out["round_casts"])[:-1]])
    np.savez(CACHE, **out)


def load(rebuild=False):
    """All states (flat, in round order) and rounds (round_*), built once and cached."""
    if rebuild or not CACHE.exists():
        build()
    with np.load(CACHE) as z:
        return {k: z[k] for k in z.files}


def mid_round(d):
    """Per state: is it mid-round (see features.COMMIT_DISTANCE), does it open such a stretch, and is it
    a quiet moment of one, with no fight going on. Uses the true positions, whatever the model sees."""
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    sites, exists = site_table()
    sites = np.where(exists[..., None], sites, np.inf)[d["round_map"][rows]]
    alive = d["health"] > 0
    attackers = alive[:, :SLOTS_PER_SIDE]
    near = np.linalg.norm(d["xy"][:, :SLOTS_PER_SIDE, None] - sites[:, None], axis=-1) < COMMIT_DISTANCE
    most = (near & attackers[..., None]).sum(1) * 2 > attackers.sum(1)[:, None]
    spike = np.linalg.norm(d["spike_xy"][:, None] - sites, axis=-1) < COMMIT_DISTANCE
    committed = (most & spike).any(1)

    mid = (d["since_fight"] < NEVER) & attackers.any(1) & alive[:, SLOTS_PER_SIDE:].any(1) & ~committed
    before = np.concatenate([[False], mid[:-1]])
    before[d["round_start"]] = False
    return mid, mid & ~before, mid & (d["since_fight"] >= QUIET_SECONDS)


def buy_types(d):
    """[round, 2] index into BUYS for the attackers and the defenders."""
    mean = d["round_starts"][:, :, 0].reshape(-1, 2, SLOTS_PER_SIDE).mean(2)
    buy = np.where(mean < ECO_BELOW, BUYS.index("eco"), np.where(mean < FULL_FROM, BUYS.index("force"), BUYS.index("full")))
    return np.where(np.isin(d["round_number"], PISTOL_ROUNDS)[:, None], BUYS.index("pistol"), buy)


def site_table():
    """[map, 3, 2] site positions and [map, 3] which exist."""
    xy, exists = np.zeros((len(MAPS), 3, 2), np.float32), np.zeros((len(MAPS), 3), bool)
    for m, name in enumerate(MAPS):
        n = len(SITE_XY[name])
        xy[m, :n], exists[m, :n] = SITE_XY[name], True
    return xy, exists


if __name__ == "__main__":
    d = load(rebuild=True)
    for i, name in enumerate(SPLITS):
        on = d["round_split"] == i
        print(f"{name}: {len(np.unique(d['round_series'][on]))} series, {on.sum()} rounds, "
              f"{d['round_n'][on].sum()} states, {np.mean(d['round_label'][on] == NO_PLANT):.0%} without a plant")
