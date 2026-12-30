import argparse
from pathlib import Path

import numpy as np

from baselines import OUT
from dataset import A, MAPS, N_SITES, NEVER, NOWHERE, load, mid_round, setups, site_table
from features import STEP_SECONDS
from humans import episodes, settled
from landings import smokes
from stacks import usual_setup

NEAR, EMPTY_FOR = 3000.0, 3
RECENT, QUIET = 10.0, 10.0
AGAIN = 1000


def signs_at(d, rows, counts, known):
    index, first = np.arange(len(rows)), d["round_start"][rows]
    sites, exists = site_table()
    m = d["round_map"][rows]
    real = exists[m]
    smoke = smokes(d, rows, A)
    fight = np.where(real, np.linalg.norm(d["fight_xy"][:, None] - sites[m], axis=-1), np.inf)
    here = (fight < NEAR) & (fight == fight.min(1, keepdims=True)) & (d["since_fight"] < NEVER)[:, None]
    alive = d["health"][:, A] > 0
    gap = np.linalg.norm(d["seen_xy"][:, A, None] - sites[m][:, None], axis=-1)
    gap = np.where(real[:, None], gap, np.inf)
    seen = (gap < NEAR) & (gap == gap.min(2, keepdims=True)) & alive[..., None]
    fresh = seen & (d["seen_age"][:, A] < RECENT)[..., None]
    lit, ever = smoke[..., 0], smoke[..., 2]
    elsewhere = lambda x: (x.sum(1, keepdims=True) - x) > 0
    before = np.maximum(index - EMPTY_FOR, first)
    trusted = known & known[before]
    empty = (counts == 0) & trusted[:, None]
    left = empty & (counts[before] > 0)
    quiet = (d["since_fight"] >= QUIET)[:, None] & (d["since_fight"] < NEVER)[:, None]
    fighting = (d["since_fight"] < QUIET)[:, None]
    return {
        "smoke near the site": lit > 0,
        "two smokes near the site": lit > 1,
        "smoke near this site only": (lit > 0) & ~elsewhere(lit),
        "smoke here, last fight at another site": (lit > 0) & elsewhere(here),
        "last fight here, under 10 s ago": here & fighting,
        "last fight here, then 10+ s of quiet": here & quiet,
        "last fight at another site, 10+ s of quiet": elsewhere(here) & quiet,
        "one attacker seen here in the last 10 s": fresh.sum(1) == 1,
        "two or more seen here in the last 10 s": fresh.sum(1) >= 2,
        "no defender on the site": empty,
        "last defender just left the site": left,
        "no defender here, smoke here": empty & (lit > 0),
        "no defender here, no smoke here": empty & (lit == 0),
        "an old smoke here, none now": (lit == 0) & (ever > 0),
    }, real


def usually(d, rows, on, real):
    m, clock = d["round_map"][rows], np.minimum(d["time"] // 20, 3).astype(int)
    hit = np.full((len(MAPS), 4, N_SITES), 0.0)
    n = np.zeros((len(MAPS), 4, 1))
    y = d["target"].astype(int)
    share = 1 / np.maximum(np.bincount(rows[on], minlength=len(d["round_n"])), 1)[rows]
    np.add.at(hit, (m[on], clock[on], y[on]), share[on])
    np.add.at(n, (m[on], clock[on]), share[on][:, None])
    overall = hit.sum(1, keepdims=True) / np.maximum(n.sum(1, keepdims=True), 1e-9)
    return ((hit + 20 * overall) / (n + 20))[m, clock]


def lift(hit, base, rounds, seed=0):
    ids, group = np.unique(rounds, return_inverse=True)
    n, gap = np.bincount(group), np.bincount(group, hit - base)
    pick = np.random.default_rng(seed).integers(len(ids), size=(AGAIN, len(ids)))
    return np.quantile(gap[pick].sum(1) / n[pick].sum(1), [0.025, 0.975])


def show_empty(d, rows, on, base, counts, known):
    i, s = np.nonzero(on)
    keep = np.unique(rows[i] * N_SITES + s, return_index=True)[1]
    i, s = i[keep], s[keep]
    y, m, r = d["target"][i].astype(int), d["round_map"][rows[i]], rows[i]
    print("\nsmoke near a site with no defender, all matches")
    for k, name in enumerate(MAPS):
        if (m == k).sum() >= 100:
            print(f"    {name:10s}{(m == k).sum():6d} rounds, usual {base[i, s][m == k].mean():.0%}, went {(y == s)[m == k].mean():.0%}")
    end = i + np.round(d["until"][i] / STEP_SECONDS).astype(int)
    came = np.array([(counts[a:b + 1, z] * known[a:b + 1]).max() > 0 for a, b, z in zip(i, end, s)])
    even = (d["health"][i, :5] > 0).sum(1) == (d["health"][i, 5:] > 0).sum(1)
    won, went, slow = d["round_attack_won"][r], y == s, d["until"][i] >= 6
    for name, on in (("all", went & slow), ("even numbers", went & slow & even)):
        print(f"    they went there 6+ s later, {name}: a defender got there first in {came[on].mean():.0%}, attackers won "
              f"{won[on & came].mean():.0%} of {(on & came).sum()} then, {won[on & ~came].mean():.0%} of {(on & ~came).sum()} otherwise")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", type=Path, default=OUT)
    parser.add_argument("--probs", default="transformer_defenders_both_probs.npy")
    args = parser.parse_args()
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    last = (d["round_start"] + d["round_n"] - 1)[rows]
    near, known = setups(d, rows)
    counts, mid, y, split = near.sum(1), mid_round(d)[0], d["target"].astype(int), d["round_split"][rows]
    signs, real = signs_at(d, rows, counts, known)
    extra = np.where(real, counts - usual_setup(d, rows, counts, known & mid), -np.inf)
    ahead = mid & (d["until"] > 0) & (y != NOWHERE)
    base = usually(d, rows, ahead & (split < 2), real)

    print(f"{'first time the sign is on, mid-round':46s}{'earlier':>8s}{'usual':>7s}{'went':>6s}{'test':>7s}{'usual':>7s}{'went':>6s}  {'lift, test':16s}"
          f"{'lead':>5s}{'extra defenders: then':>23s}{'8 s later':>11s}")
    for name, on in signs.items():
        cells = []
        for part in (split < 2, split == 2):
            i, s = np.nonzero(on & real & (ahead & part)[:, None])
            keep = np.unique(rows[i] * N_SITES + s, return_index=True)[1]
            i, s = i[keep], s[keep]
            cells.append((i, s, (y[i] == s).astype(float), base[i, s]))
        (_, _, h0, b0), (i, s, h, b) = cells
        lo, hi = lift(h, b, rows[i])
        later = np.minimum(i + 4, last[i])
        fair, after = known[i], known[later] & (d["until"][i] > 8)
        print(f"{name:46s}{len(h0):8d}{b0.mean():7.0%}{h0.mean():6.0%}{len(h):7d}{b.mean():7.0%}{h.mean():6.0%}  {100 * lo:+5.1f} to {100 * hi:+5.1f}"
              f"{np.median(d['until'][i][h > 0]):5.0f}{extra[i, s][fair].mean():+23.2f}{extra[later, s][after].mean():+11.2f}")

    show_empty(d, rows, signs["no defender here, smoke here"] & real & ahead[:, None], base, counts, known)

    odds = np.load(args.folder / args.probs)[:, :4]
    guess, lean = np.where(real, odds[:, :NOWHERE], -1).argmax(1), extra.argmax(1)
    start, end = episodes(d, rows, ahead & (split == 2))
    goal, long = y[start], end - start >= 5
    model, held = settled(guess, start, end, goal, known), settled(lean, start, end, goal, known)
    seen, missed = long & (model >= 10), ~(held >= 4)
    groups = {"model early, defenders not": seen & missed, "both": seen & ~missed, "defenders only": long & ~(model >= 10) & ~missed,
              "neither": long & ~(model >= 10) & missed}
    won = d["round_attack_won"][rows[start]]
    print("\n" + ", ".join(f"{k}: {g.sum()} rounds, attackers won {won[g].mean():.0%}" for k, g in groups.items()))
    fixed = np.minimum(end - 5, len(rows) - 1)
    print(f"\n{'sign on at the site they went to':46s}" + "".join(f"{k:>28s}" for k in groups) + "   (10 s before they show up)")
    for name, on in signs.items():
        print(f"{name:46s}" + "".join(f"{on[fixed[g], goal[g]].mean():>28.0%}" for g in groups.values()))


if __name__ == "__main__":
    main()
