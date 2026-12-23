import argparse
from pathlib import Path

import numpy as np

from baselines import OUT, map_prior
from dataset import A, D, MAPS, N_SITES, load, mid_round, places, setups, site_table
from features import MOST, NOWHERE, STEP_SECONDS
from stacks import usual_setup
from switches import names_of

LEAN = 1.0
DRAWS = 1000
BEFORE = [(20, 22), (14, 16), (10, 12), (4, 6), (2, 4)]


def spread(a, b, rounds):
    ids, group = np.unique(rounds, return_inverse=True)
    n = np.bincount(group)
    gap = np.bincount(group, a.astype(float) - b)
    pick = np.random.default_rng(0).integers(len(ids), size=(DRAWS, len(ids)))
    return np.quantile(gap[pick].sum(1) / n[pick].sum(1), [0.025, 0.975])


def versus(title, on, ours, theirs, luck, rows):
    lo, hi = spread(ours[on], theirs[on], rows[on])
    print(f"{title:46s}{on.sum():8d}{len(np.unique(rows[on])):8d}{theirs[on].mean():9.1%}{ours[on].mean():9.1%}{luck[on].mean():9.1%}"
          f"   {100 * lo:+.1f} to {100 * hi:+.1f}")


def episodes(d, rows, on):
    first = np.unique(rows[on], return_index=True)[1]
    start = np.nonzero(on)[0][first]
    return start, start + np.round(d["until"][start] / STEP_SECONDS).astype(int)


def settled(pick, start, end, target, known):
    out = np.full(len(start), np.nan)
    for k, (i, j) in enumerate(zip(start, end)):
        run = np.arange(i, j)[known[i:j]]
        wrong = np.nonzero(pick[run] != target[k])[0]
        begin = wrong[-1] + 1 if len(wrong) else 0
        if begin < len(run):
            out[k] = (j - run[begin]) * STEP_SECONDS
    return out


def reinforced(d, rows, start, end, target):
    place, last = places(d, rows, D), (d["round_start"] + d["round_n"] - 1)[rows]
    before, after = np.full(len(start), np.nan), np.full(len(start), np.nan)
    for k, (i, j) in enumerate(zip(start, end)):
        block = place[i:last[j] + 1]
        home = block[0].copy()
        for t, now in enumerate(block):
            came = (now == target[k]) & (home >= 0) & (home != target[k])
            home = np.where(now >= 0, now, home)
            if came.any():
                when = (j - i - t) * STEP_SECONDS
                (before if when > 0 else after)[k] = when
                break
    return before, after


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", type=Path, default=OUT)
    args = parser.parse_args()
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    index, real = np.arange(len(rows)), site_table()[1][d["round_map"][rows]]
    near, known = setups(d, rows)
    counts, mid, target = near.sum(1), mid_round(d)[0], d["target"].astype(int)
    usual = usual_setup(d, rows, counts, known & mid)
    extra = np.where(real, counts - usual, -np.inf)
    odds = np.load(args.folder / "gbm_defenders_probs.npy")
    assert len(odds) == len(rows)
    guess = np.where(real, odds[:, :NOWHERE], -1).argmax(1)
    lean, leaning = extra.argmax(1), extra.max(1) >= LEAN
    luck = map_prior(d)[d["round_map"][rows], :N_SITES].argmax(1)

    test = d["round_split"][rows] == 2
    ahead = test & mid & (target != NOWHERE) & (d["until"] > 0)
    fair = ahead & known
    ours, theirs, usually = guess == target, lean == target, luck == target
    three = real.all(1)
    print(f"{'defense, before the attackers show up':46s}{'moments':>8s}{'rounds':>8s}{'players':>9s}{'model':>9s}{'map':>9s}   model ahead by")
    versus("all moments", fair, ours, theirs, usually, rows)
    versus("two-site maps", fair & ~three, ours, theirs, usually, rows)
    versus("three-site maps", fair & three, ours, theirs, usually, rows)
    versus("defenders clearly lean to one site", fair & leaning, ours, theirs, usually, rows)
    for lo, hi in BEFORE:
        versus(f"{lo}-{hi} s before", fair & (d["until"] > lo) & (d["until"] <= hi), ours, theirs, usually, rows)
    both = fair & leaning
    print(f"clear lean in {leaning[fair].mean():.0%} of moments; model and players agree in {(guess == lean)[both].mean():.0%} of those, "
          f"right {ours[both & (guess == lean)].mean():.0%}; when they differ, model right {ours[both & (guess != lean)].mean():.0%}, "
          f"players right {theirs[both & (guess != lean)].mean():.0%}")

    start, end = episodes(d, rows, ahead)
    goal, long = target[start], end - start >= 5
    model = settled(guess, start, end, goal, np.ones(len(rows), bool))
    model_known = settled(guess, start, end, goal, known)
    fixed = settled(luck, start, end, goal, known)
    held = settled(lean, start, end, goal, known)
    before, after = reinforced(d, rows, start, end, goal)
    print(f"\nfirst show-up after the first contact: {len(start)} test rounds, {long.sum()} with 10 s or more to work with")
    for name, lead in (("model settles on the site", model), ("model, trusted moments only", model_known),
                       ("defenders' lean settles on the site", held),
                       ("always picking the map's usual site", fixed), ("first defender from another site gets there", before)):
        x = lead[long]
        print(f"{name:46s}in time {np.mean(x > 0):4.0%}, median {np.nanmedian(x):3.0f} s before, 10+ s before in {np.mean(x >= 10):.0%}")
    print(f"first defender from another site arrives only after the attackers: {np.mean(~np.isnan(after[long])):.0%}, "
          f"median {-np.nanmedian(after[long]):.0f} s after; never {np.mean(np.isnan(before[long]) & np.isnan(after[long])):.0%}")
    a, b = np.nan_to_num(model_known[long]), np.nan_to_num(held[long])
    print(f"who settled first: model {np.mean(a > b):.0%}, defenders {np.mean(b > a):.0%}, same time or neither {np.mean(a == b):.0%}")
    moved = long & ~(np.isnan(before) & np.isnan(after))
    a, b = model[moved], np.where(np.isnan(before), after, before)[moved]
    print(f"{moved.sum()} rounds where a defender rotated in: model settled earlier in {np.mean(a > b):.0%}, "
          f"by {np.median((a - b)[a > b]):.0f} s at the median, never settled in {np.mean(np.isnan(a)):.0%}")

    setup = np.load(args.folder / "stacks_probs.npz")["counts"]
    weak_guess = np.where(real, setup @ np.arange(MOST + 1), np.inf).argmin(1)
    capped = np.where(real, np.minimum(counts, MOST), 99)
    weakest = capped == capped.min(1, keepdims=True)
    unequal = ~(weakest | ~real).all(1)
    named, went = weakest[index, weak_guess], weakest[index, np.minimum(target, N_SITES - 1)]
    chance = weakest.sum(1) / real.sum(1)
    print(f"\n{'attack, the weakest site at that moment':46s}{'moments':>8s}{'rounds':>8s}{'players':>9s}{'model':>9s}{'random':>9s}   model ahead by")
    versus("all moments", fair & unequal, named, went, chance, rows)
    versus("two-site maps", fair & unequal & ~three, named, went, chance, rows)
    versus("three-site maps", fair & unequal & three, named, went, chance, rows)
    for lo, hi in BEFORE:
        versus(f"{lo}-{hi} s before", fair & unequal & (d["until"] > lo) & (d["until"] <= hi), named, went, chance, rows)
    at = fair & (d["until"] > 10) & (d["until"] <= 12)
    won, even = d["round_attack_won"][rows], (d["health"][:, A] > 0).sum(1) == (d["health"][:, D] > 0).sum(1)
    print("\nattackers' win rate, 10-12 s before they show up")
    for name, on in (("went to the weakest site", at & unequal & went), ("went somewhere else", at & unequal & ~went),
                     ("went where the model said was weakest", at & (weak_guess == target)),
                     ("went against the model", at & (weak_guess != target))):
        print(f"{name:46s}{on.sum():6d} rounds {won[on].mean():5.0%}, even numbers {(on & even).sum():5d} rounds {won[on & even].mean():5.0%}")

    print("\nexamples: model right 10+ s before, defenders leaning elsewhere until the attackers arrived; then the reverse")
    series = names_of(d)
    clear = np.array([(leaning & known)[i:j].sum() > 0.7 * (j - i) for i, j in zip(start, end)])
    for name, on in (("model first", (model_known >= 14) & np.isnan(held) & clear), ("defenders first", (held >= 14) & np.isnan(model_known) & clear)):
        picks = np.nonzero(on & long)[0]
        print(f"{name}: {len(picks)} rounds")
        for k in picks[::max(len(picks) // 5, 1)][:6]:
            i, j = start[k], end[k]
            r, info = rows[i], series[str(d["round_series"][rows[i]])]
            print(f"  {info['teams']}, {info['event']}, {info['scheduled_start'][:10]}, {MAPS[d['round_map'][r]]} round {d['round_number'][r]}: "
                  f"{(d['health'][i, A] > 0).sum()}v{(d['health'][i, D] > 0).sum()} at {d['time'][i]:.0f} s, showed up on {'ABC'[goal[k]]} at "
                  f"{d['time'][i] + d['until'][i]:.0f} s, attackers {'won' if d['round_attack_won'][r] else 'lost'}")
            for t in range(i, j, 3):
                print(f"    {d['time'][t]:3.0f} s model {[round(float(x), 2) for x in odds[t]]} defenders {counts[t].tolist()} usual {[round(float(x), 1) for x in usual[t]]}"
                      f"{'' if known[t] else ' (old positions)'}")


if __name__ == "__main__":
    main()
