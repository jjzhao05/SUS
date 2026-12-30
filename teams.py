import argparse
import csv
from pathlib import Path

import numpy as np

from baselines import OUT
from dataset import A, D, MAPS, N_SITES, NOWHERE, load, mid_round, set_toward, setups
from features import DATA_DIR, STEP_SECONDS
from misses import signs_at
from signals import loss
from stacks import find_stacks, usual_setup
from switches import names_of

SHUFFLES = 2000
PRIOR = 30
FEWEST = 4


def team_names():
    with open(DATA_DIR / "meta" / "teams.csv", newline="", encoding="utf-8") as f:
        return {row["team_id"]: row["name"] for row in csv.DictReader(f) if row["title"] == "val"}


def first_of(on, rows):
    i, s = np.nonzero(on)
    keep = np.unique(rows[i] * N_SITES + s, return_index=True)[1]
    return i[keep], s[keep]


def first_moment(on, rows):
    i = np.nonzero(on)[0]
    return i[np.unique(rows[i], return_index=True)[1]]


def habits(d, rows, folder, probs):
    near, known = setups(d, rows)
    counts, mid, y = near.sum(1), mid_round(d)[0], d["target"].astype(int)
    signs, real = signs_at(d, rows, counts, known)
    ahead, shows = mid & (d["until"] > 0), y != NOWHERE
    alive = d["health"] > 0
    held_out = d["round_split"][rows] > 0
    found = {}

    def add(name, i, value, cell, side=0, per_map=False, percent=True):
        found[name] = (rows[i], np.asarray(value, float), cell, side, per_map, percent)

    for name, sign in (("goes where its smoke is, nobody on site", "no defender here, smoke here"), ("goes where its smoke is", "smoke near the site"),
                       ("goes where the last fight was", "last fight here, under 10 s ago"),
                       ("goes where an attacker was just seen", "one attacker seen here in the last 10 s")):
        i, s = first_of(signs[sign] & real & (ahead & shows)[:, None], rows)
        add(name, i, y[i] == s, d["round_map"][rows[i]] * N_SITES + s)
    held, site, _ = set_toward(d, rows)
    i = first_moment(held & ahead & shows & ~((y == site) & (d["until"] < 4)), rows)
    add("leaves the site it was set on", i, y[i] != site[i], d["round_map"][rows[i]] * N_SITES + site[i])
    first = d["round_start"]
    r = np.nonzero(d["target"][first] != NOWHERE)[0]
    when = d["until"][first[r]]
    add("shows up within 30 s", first[r], when <= 30, d["round_map"][r])
    add("seconds until it shows up", first[r], when, d["round_map"][r], percent=False)
    add("shows up within 30 s, per map", first[r], when <= 30, d["round_map"][r], per_map=True)
    add("shows up on A first, per map", first[r], y[first[r]] == 0, d["round_map"][r], per_map=True)
    one_down = first_moment(mid & (alive[:, A].sum(1) == 4) & (alive[:, D].sum(1) == 5), rows)
    add("never shows up after losing the first player", one_down, y[one_down] == NOWHERE, d["round_map"][rows[one_down]])
    odds = np.load(folder / probs)[:, :4]
    i = np.nonzero(ahead & shows & (d["until"] >= 10) & held_out)[0]
    share = 1 / np.bincount(rows[i], minlength=len(d["round_n"]))[rows[i]]
    r = np.unique(rows[i])
    total = np.bincount(rows[i], loss(odds[i], np.minimum(y[i], N_SITES - 1)) * share, len(d["round_n"]))[r]
    add("hard to call 10+ s early (model loss, last 25% of matches)", first[r], total, d["round_map"][r], percent=False)

    extra = np.where(real, counts - usual_setup(d, rows, counts, known & mid), -np.inf)
    i, s = first_of(signs["no defender here, smoke here"] & real & (ahead & shows & (d["until"] >= 6))[:, None], rows)
    went = y[i] == s
    i, s = i[went], s[went]
    end = i + np.round(d["until"][i] / STEP_SECONDS).astype(int)
    came = [(counts[a:b + 1, z] * known[a:b + 1]).max() > 0 for a, b, z in zip(i, end, s)]
    add("nobody gets back to a smoked empty site in time", i, ~np.array(came), d["round_map"][rows[i]] * N_SITES + s, side=1)
    five = first_moment(mid & known & alive[:, D].all(1), rows)
    add("leaves a site empty as mid-round starts", five, ((counts == 0) & real)[five].any(1), d["round_map"][rows[five]], side=1)
    i = first_moment(ahead & shows & known & (d["until"] >= 8) & (d["until"] <= 12), rows)
    add("leans to the wrong site 10 s before a hit", i, extra[i].argmax(1) != y[i], d["round_map"][rows[i]] * N_SITES + y[i], side=1)
    stacked = find_stacks(counts, usual_setup(d, rows, counts, known & mid), real)[1].any(1)
    on = mid & known
    rounds = np.unique(rows[on])
    add("time spent stacked on one site", first[rounds], np.bincount(rows[on], stacked[on], len(first))[rounds] / np.bincount(rows[on], minlength=len(first))[rounds],
        d["round_map"][rounds], side=1)
    return found


def expected(value, cell, team, region):
    _, c = np.unique(cell, return_inverse=True)
    _, cr = np.unique(cell * 100 + region, return_inverse=True)
    _, t = np.unique(team, return_inverse=True)

    def without(g, prior, weight):
        both = np.unique(g * (t.max() + 1) + t, return_inverse=True)[1]
        total, n = np.bincount(g, value)[g] - np.bincount(both, value)[both], np.bincount(g)[g] - np.bincount(both)[both]
        return (total + weight * prior) / (n + weight)

    out = without(c, value.mean(), PRIOR)
    return without(cr, out, PRIOR)


def pairs(total, n, team, half=None):
    size = team.max() + 1
    if half is None:
        top = np.bincount(team, total, size) ** 2 - np.bincount(team, total ** 2, size)
        bottom = np.bincount(team, n, size) ** 2 - np.bincount(team, n ** 2, size)
    else:
        top = np.bincount(team, total * (half == 0), size) * np.bincount(team, total * half, size)
        bottom = np.bincount(team, n * (half == 0), size) * np.bincount(team, n * half, size)
    return top, bottom


def shuffled(team, region, g):
    out = team.copy()
    for k in np.unique(region):
        on = np.nonzero(region == k)[0]
        out[on] = out[g.permutation(on)]
    return out


def test(d, name, found, dates, regions, names, show):
    r, value, cell, side, per_map, percent = found
    team = d["round_teams"][r, side].astype(int)
    key = team * 100 + d["round_map"][r] if per_map else team
    region = regions[r]
    left = value - expected(value, cell, key, region)
    unit, u = np.unique(np.stack([key, d["round_series"][r].astype(int)], 1), axis=0, return_inverse=True)
    u = u.ravel()
    n, total = np.bincount(u).astype(float), np.bincount(u, left)
    where = np.zeros(len(unit), int)
    where[u] = region
    when = np.array([dates[s] for s in unit[:, 1]])
    ids, t = np.unique(unit[:, 0], return_inverse=True)
    for k in np.unique(where):
        on = where == k
        total[on] -= n[on] * total[on].sum() / n[on].sum()
    half = np.zeros(len(unit), int)
    for k in range(len(ids)):
        mine = np.nonzero(t == k)[0]
        mine = mine[np.argsort(when[mine], kind="stable")]
        half[mine[np.cumsum(n[mine]) > n[mine].sum() / 2]] = 1
    g = np.random.default_rng(0)
    top, bottom = pairs(total, n, t)
    spread = top.sum() / bottom.sum()
    top2, bottom2 = pairs(total, n, t, half)
    lasting = top2.sum() / bottom2.sum()
    luck = np.zeros((SHUFFLES, 2))
    for i in range(SHUFFLES):
        other = shuffled(t, where, g)
        a, b = pairs(total, n, other)
        a2, b2 = pairs(total, n, other, half)
        luck[i] = a.sum() / b.sum(), a2.sum() / b2.sum()
    boot = g.integers(len(ids), size=(SHUFFLES, len(ids)))
    lo, hi = np.quantile(top[boot].sum(1) / bottom[boot].sum(1), [0.025, 0.975])
    root = lambda x: np.sign(x) * np.sqrt(abs(x)) * (100 if percent else 1)
    per = np.bincount(t, n)
    mean, series = np.bincount(t, total) / per, np.bincount(t)
    noise = np.average((total - n * mean[t]) ** 2 / n)
    early, late = np.bincount(t, n * (half == 0)), np.bincount(t, n * half)
    both = (early >= 10) & (late >= 10)
    a, b = np.bincount(t, total * (half == 0))[both] / early[both], np.bincount(t, total * half)[both] / late[both]
    w = np.minimum(early, late)[both]
    c = np.cov(a, b, aweights=w)
    p, p2 = (1 + (luck[:, 0] >= spread).sum()) / (SHUFFLES + 1), (1 + (luck[:, 1] >= lasting).sum()) / (SHUFFLES + 1)
    unit_ = 100 if percent else 1
    print(f"{name:60s}{len(value):7d}{len(ids):5d}{np.median(per):7.0f}{unit_ * value.mean():8.1f}{root(spread):+8.1f} ({root(lo):+.1f} to {root(hi):+.1f}){p:8.4f}"
          f"{root(lasting):+9.1f}{p2:8.4f}{c[0, 1] / np.sqrt(c[0, 0] * c[1, 1]):+7.2f} of {both.sum():3d}{noise / max(spread, 1e-9):8.0f}", flush=True)
    if show:
        trust = per * max(spread, 0) / (per * max(spread, 0) + noise)
        ok = (series >= FEWEST) & (per >= 20)
        order = np.argsort(mean * trust)
        order = order[ok[order]]
        for k in list(order[:4]) + list(order[-4:]) + [k for k in order if "Cloud9" in names.get(str(ids[k] // 100 if per_map else ids[k]), "")]:
            team_id, extra = (ids[k] // 100, f" {MAPS[ids[k] % 100]}") if per_map else (ids[k], "")
            error = np.sqrt(noise / per[k])
            print(f"      {names.get(str(team_id), team_id) + extra:36s}{unit_ * mean[k]:+7.1f} +-{1.96 * unit_ * error:5.1f}, best guess {unit_ * mean[k] * trust[k]:+6.1f}"
                  f"  {per[k]:.0f} in {series[k]} matches, earlier {unit_ * np.sum((total * (half == 0))[t == k]) / max(early[k], 1):+.1f}, "
                  f"later {unit_ * np.sum((total * half)[t == k]) / max(late[k], 1):+.1f}")
    return p, p2


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", type=Path, default=OUT)
    parser.add_argument("--probs", default="transformer_defenders_both_probs.npy")
    parser.add_argument("--show", action="store_true", help="list the teams furthest from the rest")
    args = parser.parse_args()
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    series = names_of(d)
    dates = {int(k): v["scheduled_start"] for k, v in series.items()}
    region = np.array([e.split(" - ")[0] for e in d["round_event"]])
    region = np.unique(region, return_inverse=True)[1]
    print(f"{'':60s}{'times':>7s}{'teams':>5s}{'median':>7s}{'mean':>8s}{'true spread':>26s}{'p':>8s}{'lasting':>9s}{'p':>8s}{'early-late':>14s}{'needed':>8s}")
    for name, found in habits(d, rows, args.folder, args.probs).items():
        test(d, name, found, dates, region, team_names(), args.show)


if __name__ == "__main__":
    main()
