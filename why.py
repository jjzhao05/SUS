import argparse
import re
from math import factorial
from pathlib import Path

import lightgbm as lgb
import numpy as np

from baselines import OUT, inputs, recent_casts
from dataset import MAPS, NEVER, load, mid_round, site_table
from features import CLASSES, SLOTS_PER_SIDE, STEP_SECONDS
from landings import SMOKE_SECONDS, landings

TYPICAL = 200
SIGNS = {
    "where attackers were last seen": "att_dist att_near att_mean att_mean_change seen_age seen_recently known_attackers",
    "where the defenders stand": "def_dist def_near def_mean def_mean_change position_age",
    "where the last fight was": "fight_dist since_fight",
    "attackers' smokes and walls": "att_smokes",
    "attackers' ability use": "att_casts casts",
    "defenders' own ability use": "def_casts def_toward",
    "this team's habits on the map": "tendency",
    "these players' habits on the map": "player_tendency",
    "earlier rounds in this match": "game_past game_last past past_mean",
    "map, clock, score and players alive": "map time round score alive health",
    "money, buys and ultimates": "economy buy loadout ults",
}


def sign_of(name):
    base = re.sub(r"_mean_change\d(_\d+)?$", "_mean_change", name)
    base = base if base.endswith("_change") else re.sub(r"_\d+$", "", base)
    return next(i for i, bases in enumerate(SIGNS.values()) if base in bases.split())


def signs_of(model, x, others, group):
    n = len(SIGNS)
    subsets = ((np.arange(2 ** n)[:, None] >> np.arange(n)) & 1).astype(bool)
    chance = np.zeros((2 ** n, len(CLASSES)))
    for k in range(0, 2 ** n, 128):
        own = subsets[k:k + 128][:, group]
        mixed = np.where(own[:, None], x, others[None])
        chance[k:k + 128] = model.predict(mixed.reshape(-1, len(x))).reshape(len(own), len(others), -1).mean(1)
    size = subsets.sum(1)
    weight = np.array([factorial(k) * factorial(n - k - 1) / factorial(n) for k in range(n)])
    out = np.zeros((n, len(CLASSES)))
    for i in range(n):
        without = np.nonzero(~subsets[:, i])[0]
        out[i] = (weight[size[without]][:, None] * (chance[without + 2 ** i] - chance[without])).sum(0)
    assert np.allclose(chance[0] + out.sum(0), chance[-1], atol=1e-6)
    return chance[0], out


def place(xy, sites):
    gap = np.linalg.norm(sites - xy, axis=1)
    return f"{gap.min() / 100:.0f} m from {CLASSES[gap.argmin()]}"


def what_happened(d, r, i, sites, spots, shown):
    alive, agents = d["health"][i] > 0, d["round_agents"][r]
    seen = [f"{agents[p]} {place(d['seen_xy'][i, p], sites)} {d['seen_age'][i, p]:.0f} s ago"
            for p in range(SLOTS_PER_SIDE) if alive[p] and d["seen_age"][i, p] < NEVER]
    print(f"    attackers seen: {', '.join(seen) or 'none'}; dead: {', '.join(agents[p] for p in range(10) if not alive[p]) or 'none'}")
    print(f"    attackers really: {', '.join(f'{agents[p]} {place(d['xy'][i, p], sites)}' for p in range(5) if alive[p])}")
    print(f"    defenders: {', '.join(f'{agents[p]} {place(d['xy'][i, p], sites)}' for p in range(5, 10) if alive[p])}")
    fight = f"{place(d['fight_xy'][i], sites)}, {d['since_fight'][i]:.0f} s ago" if d["since_fight"][i] < NEVER else "none"
    print(f"    last fight: {fight}; spike {place(d['spike_xy'][i], sites)}")
    cast, real = recent_casts(d, d["round_cast_start"][[r]], np.array([i]))
    recent = [c for c, on in zip(cast[0], real[0]) if on and d["time"][i] - d["cast_time"][c] < SMOKE_SECONDS]
    print("    casts: " + ", ".join(f"{agents[d['cast_actor'][c]]} {d['cast_name'][c]} {d['cast_time'][c]:.0f} s"
                                    + (f" ({place(spots[c], sites)})" if shown[c] else "") for c in recent[::-1]))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("series")
    parser.add_argument("map", choices=MAPS)
    parser.add_argument("round", type=int)
    parser.add_argument("--site", choices=CLASSES[:3])
    parser.add_argument("--between", type=float, nargs="+", default=[], help="times to explain the change between")
    parser.add_argument("--folder", type=Path, default=OUT)
    args = parser.parse_args()
    d = load()
    r = np.nonzero((d["round_series"] == args.series) & (d["round_map"] == MAPS.index(args.map)) & (d["round_number"] == args.round))[0]
    if len(r) != 1:
        parser.error(f"{len(r)} rounds match")
    r = r[0]
    states = np.arange(d["round_start"][r], d["round_start"][r] + d["round_n"][r])
    site = CLASSES.index(args.site) if args.site else int(d["round_label"][r])
    x, names = inputs(d, "defenders")
    group = np.array([sign_of(n) for n in names])
    model = lgb.Booster(model_file=str(args.folder / "gbm_defenders.txt"))
    assert model.feature_name() == names
    odds, mid = model.predict(x[states]), mid_round(d)[0]
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    usual = np.nonzero(mid & (d["round_map"][rows] == d["round_map"][r]) & (d["round_split"][rows] == 0))[0]
    usual = x[np.random.default_rng(0).choice(usual, TYPICAL, replace=False)]
    spots, shown = landings(d)
    sites = site_table()[0][d["round_map"][r]][site_table()[1][d["round_map"][r]]]
    words = list(SIGNS)

    def show(signs):
        for g in np.argsort(-np.abs(signs[:, site])):
            if abs(signs[g, site]) >= 0.01:
                print(f"    {100 * signs[g, site]:+5.0f}  {words[g]}")

    print(f"{args.map} round {args.round}, chance of {CLASSES[site]} in points, against {TYPICAL} other mid-round moments on {args.map}")
    for k, i in enumerate(states):
        if k and d["until"][i - 1] <= 0:
            break
        print(f"\n{d['time'][i]:3.0f} s  {'  '.join(f'{c} {100 * p:.0f}' for c, p in zip(CLASSES, odds[k]))}"
              f"{'  mid-round' if mid[i] else ''}  {d['until'][i]:.0f} s before")
        what_happened(d, r, i, sites, spots, shown)
        if mid[i]:
            base, signs = signs_of(model, x[i], usual, group)
            print(f"    typical moment {100 * base[site]:.0f}")
            show(signs)
    for start, end in zip(args.between[:-1], args.between[1:]):
        i, j = (states[int(t / STEP_SECONDS)] for t in (start, end))
        base, signs = signs_of(model, x[j], x[[i]], group)
        print(f"\nfrom {start:.0f} s to {end:.0f} s, {100 * base[site]:.0f} to {100 * (base + signs.sum(0))[site]:.0f}")
        show(signs)


if __name__ == "__main__":
    main()
