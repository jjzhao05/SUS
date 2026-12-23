import numpy as np

from features import (AHEAD_SECONDS, AT_SITE, BUYS, COMMIT_DISTANCE, ECO_BELOW, FULL_FROM, K, MOST, N_SLOTS, N_STEPS, NO_PLANT,
                      NOWHERE, PISTOL_ROUNDS, PROCESSED_DIR, QUIET_SECONDS, ROOT, ROTATE_SECONDS, SET_DISTANCE, SET_MARGIN,
                      SET_STEPS, SITE_XY, SLOTS_PER_SIDE, STEP_SECONDS, SURE_SECONDS)

CACHE = ROOT / "data" / "states.npz"
SPLITS = {"train": 0.75, "val": 0.10, "test": 0.15}
MAPS = sorted(SITE_XY)
NEVER = 200.0
FAR = 30000.0
N_SITES = 3
LABEL_SECONDS = 2.0
A, D = slice(0, SLOTS_PER_SIDE), slice(SLOTS_PER_SIDE, None)


def round_states(z, r):
    rows = slice(z["start"][r], z["start"][r] + z["n_steps"][r])
    times = np.maximum.accumulate(z["step_time"][rows])
    end = z["plant_time"][r] if not np.isnan(z["plant_time"][r]) else times[-1]
    query = np.arange(N_STEPS) * STEP_SECONDS
    query = query[query < end]
    if len(query) == 0:
        return None
    at = np.searchsorted(times, query, side="right") - 1

    xy, kind = z["step_xy"][rows], z["step_kind"][rows]
    actor, target, spike = z["step_actor"][rows], z["step_target"][rows], z["step_spike"][rows]
    n = len(times)

    moved = np.ones(n, bool)
    moved[1:] = (xy[1:] != xy[:-1]).any((1, 2))
    sampled = np.maximum.accumulate(np.where(moved, times, 0))

    fight = np.isin(kind, (K["damage"], K["kill"])) & (actor >= 0) & (target >= 0)
    fight &= (actor < SLOTS_PER_SIDE) != (target < SLOTS_PER_SIDE)
    seen = np.zeros((n, N_SLOTS), bool)
    seen[np.nonzero(fight)[0], actor[fight]] = True
    seen[np.nonzero(fight)[0], target[fight]] = True
    last = np.maximum.accumulate(np.where(seen, np.arange(n)[:, None], -1))
    seen_xy = np.where((last >= 0)[..., None], xy[last, np.arange(N_SLOTS)], 0)
    seen_time = np.where(last >= 0, times[last], -np.inf)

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

    spike_xy, spot = np.zeros((n, 2), np.float32), np.zeros(2, np.float32)
    for i in range(n):
        carrier = spike[i] if spike[i] >= 0 else (actor[i] if kind[i] == K["spike_drop"] else -1)
        if carrier >= 0:
            spot = xy[i, carrier]
        spike_xy[i] = spot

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


def first_kill(z, r):
    rows = slice(z["start"][r], z["start"][r] + z["n_steps"][r])
    actor, target = z["step_actor"][rows], z["step_target"][rows]
    kills = (z["step_kind"][rows] == K["kill"]) & (actor >= 0) & (target >= 0)
    kills &= (actor < SLOTS_PER_SIDE) != (target < SLOTS_PER_SIDE)
    if not kills.any():
        return 0, NO_PLANT
    i = kills.argmax()
    gap = np.linalg.norm(np.array(SITE_XY[str(z["map"][r])]) - z["step_xy"][rows][i, target[i]], axis=1)
    return 1 if actor[i] < SLOTS_PER_SIDE else -1, int(gap.argmin()) if gap.min() < AT_SITE else NO_PLANT


def show_ups(s, sites, plant, plant_time):
    alive = s["health"][:, A] > 0
    gap = np.linalg.norm(s["xy"][:, A, None] - sites, axis=-1)
    near = (gap < COMMIT_DISTANCE) & (gap.argmin(2)[..., None] == np.arange(len(sites))) & alive[..., None]
    there = near.sum(1) * 2 > alive.sum(1)[:, None]
    there &= np.concatenate([there[1:], there[-1:]])
    target, until = np.full(len(alive), plant, np.int8), np.full(len(alive), np.inf, np.float32)
    site, when = plant, plant_time if plant != NO_PLANT else np.inf
    for i in range(len(alive) - 1, -1, -1):
        if there[i].any():
            site, when = int(there[i].argmax()), s["time"][i]
        target[i], until[i] = site, when - s["time"][i]
    shown = np.nonzero(there.any(1))[0]
    last = int(there[shown[-1]].argmax()) if len(shown) else NOWHERE
    return target, until, last if plant == NO_PLANT else plant


def build():
    files = [np.load(path) for path in PROCESSED_DIR.glob("*.npz")]
    files.sort(key=lambda z: (str(z["scheduled"]), str(z["series_id"])))
    shares = np.cumsum(list(SPLITS.values()))
    states, casts, rounds = {}, {}, {}
    past = {}

    def add(table, row):
        for key, value in row.items():
            table.setdefault(key, []).append(value)

    for i, z in enumerate(files):
        z = {k: z[k] for k in z.files}
        split = int(np.searchsorted(shares, (i + 0.5) / len(files)))
        new, game = [], {}
        for r in np.argsort(z["number"], kind="stable"):
            name, team = str(z["map"][r]), str(z["teams"][r][0])
            sites = np.array(SITE_XY[name])
            planted = not np.isnan(z["plant_time"][r])
            plant = label = int(np.linalg.norm(sites - z["plant_xy"][r], axis=1).argmin()) if planted else NO_PLANT
            so_far = game.setdefault((str(z["game_id"][r]), team), [np.zeros(4), -1])
            found = round_states(z, r)
            attackers = [str(p) for p in z["players"][r][:SLOTS_PER_SIDE]]
            if found is not None:
                s, table = found
                s["target"], s["until"], label = show_ups(s, sites, plant, float(z["plant_time"][r]))
                add(states, s)
                add(casts, table)
                add(rounds, {
                    "n": len(s["time"]), "casts": len(table["cast_time"]), "label": label, "plant": plant, "map": MAPS.index(name), "split": split,
                    "series": str(z["series_id"]), "game": str(z["game_id"][r]), "event": str(z["event"]), "number": int(z["number"][r]),
                    "score": z["score"][r], "starts": z["starts"][r], "agents": z["agents"][r],
                    "teams": z["teams"][r], "players": z["players"][r],
                    "attack_won": z["attack_won"][r], "win_type": z["win_type"][r], "left": z["left"][r],
                    "first_kill": first_kill(z, r),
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
    if rebuild or not CACHE.exists():
        build()
    with np.load(CACHE) as z:
        return {k: z[k] for k in z.files}


def mid_round(d):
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
    mean = d["round_starts"][:, :, 0].reshape(-1, 2, SLOTS_PER_SIDE).mean(2)
    buy = np.where(mean < ECO_BELOW, BUYS.index("eco"), np.where(mean < FULL_FROM, BUYS.index("force"), BUYS.index("full")))
    return np.where(np.isin(d["round_number"], PISTOL_ROUNDS)[:, None], BUYS.index("pistol"), buy)


def site_table():
    xy, exists = np.zeros((len(MAPS), 3, 2), np.float32), np.zeros((len(MAPS), 3), bool)
    for m, name in enumerate(MAPS):
        n = len(SITE_XY[name])
        xy[m, :n], exists[m, :n] = SITE_XY[name], True
    return xy, exists


def at_site(d, xy, there, rows):
    sites, exists = site_table()
    m = d["round_map"][rows]
    dist = np.linalg.norm(xy[:, :, None] - sites[m][:, None], axis=-1)
    dist = np.where(there[..., None] & exists[m][:, None], dist, FAR).astype(np.float32)
    return dist, (dist < COMMIT_DISTANCE) & (dist.argmin(2)[..., None] == np.arange(N_SITES))


def setups(d, rows, who=D):
    time, sampled = d["time"], d["time"] - d["age"]
    after = np.minimum(np.arange(len(rows)) + 1, len(rows) - 1)
    has_next = (rows[after] == rows) & (sampled[after] > time)
    wait = np.where(has_next, sampled[after] - time, np.inf)
    share = np.where(has_next, d["age"] / np.maximum(sampled[after] - sampled, 1e-6), 0)[:, None, None]
    xy = d["xy"][:, who] * (1 - share) + d["xy"][after][:, who] * share
    near = at_site(d, xy, d["health"][:, who] > 0, rows)[1]
    return near, np.minimum(d["age"], wait) <= LABEL_SECONDS


def arrivals(d, rows):
    near, known = setups(d, rows, A)
    last = (d["round_start"] + d["round_n"] - 1)[rows]
    later = np.minimum(np.arange(len(rows)) + int(AHEAD_SECONDS / STEP_SECONDS), last)
    return np.minimum(near.sum(1), MOST)[later], known[later][:, None] & site_table()[1][d["round_map"][rows]]


def set_toward(d, rows):
    sites, exists = site_table()
    m, alive = d["round_map"][rows], d["health"][:, A] > 0
    players = np.linalg.norm(d["xy"][:, A, None] - sites[m][:, None], axis=-1)
    players = np.where(exists[m][:, None] & alive[..., None], players, FAR)
    spike = np.where(exists[m], np.linalg.norm(d["spike_xy"][:, None] - sites[m], axis=-1), FAR)
    toward = np.zeros((len(rows), N_SITES), bool)
    for s in range(N_SITES):
        others = np.delete(np.arange(N_SITES), s)
        there = (players[..., s] < SET_DISTANCE) & (players[..., s] + SET_MARGIN < players[..., others].min(2))
        carried = (spike[:, s] < SET_DISTANCE) & (spike[:, s] + SET_MARGIN < spike[:, others].min(1))
        toward[:, s] = (there.sum(1) * 2 > alive.sum(1)) & carried
    index, first = np.arange(len(rows)), d["round_start"][rows]
    held = toward.copy()
    for back in range(1, SET_STEPS):
        held &= toward[np.maximum(index - back, first)] & (index - back >= first)[:, None]
    return held.any(1), held.argmax(1), spike[index, held.argmax(1)]


def last_site(d, rows, site):
    index, first = np.arange(len(rows)), d["round_start"][rows]
    at = np.maximum.accumulate(np.where(site >= 0, index, -1))
    return np.where(at >= first, site[np.maximum(at, 0)], -1)


def places(d, rows, who):
    last = (d["round_start"] + d["round_n"] - 1)[rows]
    if who == A:
        held, site, _ = set_toward(d, rows)
        there = at_site(d, d["xy"][:, A], d["health"][:, A] > 0, rows)[1].sum(1) * 2 > (d["health"][:, A] > 0).sum(1)[:, None]
        return np.where(there.any(1), there.argmax(1), np.where(held, site, -1))[:, None]
    dist = at_site(d, d["xy"][:, D], d["health"][:, D] > 0, rows)[0]
    order = np.sort(dist, 2)
    site = np.where((order[..., 0] < COMMIT_DISTANCE) & (order[..., 0] + SET_MARGIN < order[..., 1]), dist.argmin(2), -1)
    after = np.minimum(np.arange(len(rows)) + 1, last)
    return np.where(site == site[after], site, -1)


def rotations(d, rows, who):
    index, last = np.arange(len(rows)), (d["round_start"] + d["round_n"] - 1)[rows]
    steps = int(ROTATE_SECONDS / STEP_SECONDS)
    moves = np.zeros((len(rows), N_SITES), bool)
    for place in places(d, rows, who).T:
        start = last_site(d, rows, place)
        for k in range(1, steps + 1):
            later = np.where(index + k <= last, place[np.minimum(index + k, last)], -1)
            on = np.nonzero((later >= 0) & (start >= 0) & (later != start))[0]
            moves[on, later[on]] = True
    if who == D:
        moves &= (d["health"][:, D] > 0).any(1)[:, None]
    sure = (index + steps > last) | (d["age"][np.minimum(index + steps, last)] <= SURE_SECONDS)
    return moves, sure[:, None] & site_table()[1][d["round_map"][rows]]


if __name__ == "__main__":
    d = load(rebuild=True)
    for i, name in enumerate(SPLITS):
        on = d["round_split"] == i
        print(f"{name}: {len(np.unique(d['round_series'][on]))} series, {on.sum()} rounds, "
              f"{d['round_n'][on].sum()} states, {np.mean(d['target'][np.repeat(on, d['round_n'])] == NOWHERE):.0%} with no show-up left")
