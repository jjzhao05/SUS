import csv

import numpy as np

from baselines import OUT, cast_toward, map_prior, nearest_site, distances, recent_casts
from dataset import A, D, MAPS, N_SITES, load, mid_round, set_toward, site_table
from features import DATA_DIR, NOWHERE, SET_DISTANCE, SET_STEPS, STEP_SECONDS
from stacks import setup_table

JUST_BEFORE = 6.0
STAY, SWITCH, NONE = range(3)


def triggers(d, rows, site, setup):
    sites = site_table()[0]
    index = np.arange(len(rows))
    before = np.maximum(index - int(JUST_BEFORE / STEP_SECONDS), d["round_start"][rows])
    alive = np.stack([(d["health"][:, who] > 0).sum(1) for who in (A, D)], 1)
    lost = alive[before] > alive
    contact = d["since_fight"] <= JUST_BEFORE
    cast, real = recent_casts(d, d["round_cast_start"][rows], index)
    cast = np.minimum(cast, len(d["cast_time"]) - 1)
    real &= (d["time"][:, None] - d["cast_time"][cast] <= JUST_BEFORE) & (d["cast_actor"][cast] >= 5)
    utility = (cast_toward(d)[cast] & real[..., None]).any(1)[index, site]
    away = np.linalg.norm(d["fight_xy"] - sites[d["round_map"][rows], site], axis=1) > SET_DISTANCE
    quiet = ~contact & ~lost.any(1) & ~utility
    known, stacked = setup["known"], setup["stacked"][index, site]
    near = setup["counts"][index, site]
    return {
        "lost a player, no trade": (lost[:, 0] & ~lost[:, 1], quiet), "traded players": (lost.all(1), quiet),
        "got a pick, lost no one": (lost[:, 1] & ~lost[:, 0], quiet), "damage, no kill": (contact & ~lost.any(1), quiet),
        "fight away from that site": (contact & away, quiet), "defender utility at that site": (utility & ~contact, quiet),
        "that site is stacked": (known & stacked, known & ~stacked), "that site is empty": (known & (near == 0), known & (near > 0)),
        "another site is stacked": (known & ~stacked & setup["stacked"].any(1), known & ~setup["stacked"].any(1)),
        "stacked, nothing happened": (known & stacked & quiet, known & ~stacked & quiet),
        "stacked, lost a player": (known & stacked & lost[:, 0] & ~lost[:, 1], known & ~stacked & lost[:, 0] & ~lost[:, 1]),
        "attackers a player down": (alive[:, 0] < alive[:, 1], alive[:, 0] == alive[:, 1]),
        "attackers a player up": (alive[:, 0] > alive[:, 1], alive[:, 0] == alive[:, 1]),
    }


def one_per_round(on, rows):
    index = np.nonzero(on)[0]
    return index[np.unique(rows[index], return_index=True)[1]]


def compare(on, others, group, outcome):
    def count(mask):
        return np.bincount(group[mask], minlength=group.max() + 1)

    n, base = count(on), count(others)
    n = np.where(base >= 20, n, 0)
    shares = []
    for what in (STAY, SWITCH, NONE):
        here = count(on & (outcome == what))
        there = count(others & (outcome == what)) / np.maximum(base, 1)
        shares.append((here[n > 0].sum() / n.sum(), (n * there).sum() / n.sum()))
    return [shares[SWITCH][i] / max(shares[STAY][i] + shares[SWITCH][i], 1e-9) for i in (0, 1)] + [s for pair in shares for s in pair]


def show_triggers(d, rows, on, site, spike, setup, outcome):
    alive = np.stack([(d["health"][:, who] > 0).sum(1) for who in (A, D)], 1)
    ready = on & (np.arange(len(rows)) - d["round_start"][rows] >= SET_STEPS) & (alive > 0).all(1)
    group = np.unique(np.stack([d["round_map"][rows] * 3 + site, d["time"] // 20, spike // 1000]), axis=1, return_inverse=True)[1].ravel()
    print(f"\n{'just before, while set on a site':34s}{'rounds':>8s}{'switch':>9s}{'without':>9s}{'nowhere':>10s}{'without':>9s}")
    for name, (happened, not_happened) in triggers(d, rows, site, setup).items():
        happened, not_happened = happened & ready, not_happened & ready
        c = compare(happened, not_happened, group, outcome)
        print(f"{name:34s}{len(np.unique(rows[happened])):8d}{c[0]:9.1%}{c[1]:9.1%}{c[6]:10.1%}{c[7]:9.1%}")


def show_payoff(d, rows, on, site, setup, outcome, won, call):
    index = np.arange(len(rows))
    stacked = setup["stacked"][index, site] & setup["known"]
    groups = {"set on a site": on, "set on a stacked site": on & stacked, "set on a site with no stack": on & setup["known"] & ~stacked}
    test, called = d["round_split"][rows] == 2, call[index, site] >= 0.5
    groups |= {"test, set on a stack, model called it": on & test & stacked & called,
               "test, set on a stack, model missed it": on & test & stacked & ~called,
               "test, model called a stack, none there": on & test & setup["known"] & ~stacked & called}
    print(f"\n{'first such moment in each round':42s}{'rounds':>8s}" + "".join(f"{n:>13s}{'won':>7s}" for n in ("stayed", "switched", "nowhere")))
    for name, mask in groups.items():
        i = one_per_round(mask, rows)
        cells = [(outcome[i] == k, won[i][outcome[i] == k]) for k in (STAY, SWITCH, NONE)]
        print(f"{name:42s}{len(i):8d}" + "".join(f"{a.mean():13.1%}{w.mean() if len(w) else 0:7.0%}" for a, w in cells))


def show_stacks(d, rows, mid, setup, call, won):
    target, m = d["target"], d["round_map"][rows]
    test, real = d["round_split"][rows] == 2, setup["real"]
    alive = np.stack([(d["health"][:, who] > 0).sum(1) for who in (A, D)], 1)
    ahead = np.sign(alive[:, 0] - alive[:, 1]) + 1
    clean = mid & setup["known"]
    print(f"\n{'test rounds with a stack mid-round':42s}{'rounds':>8s}{'go there':>10s}{'usually':>9s}{'elsewhere':>11s}{'nowhere':>10s}"
          f"{'won there':>12s}{'won elsewhere':>14s}")
    key = (m * 100 + np.minimum(d["time"] // 20, 4).astype(int) * 10 + ahead)
    rates = np.zeros((key.max() + 1, N_SITES))
    for s in range(N_SITES):
        on = clean & ~setup["stacked"][:, s] & real[:, s]
        rates[:, s] = np.bincount(key[on], target[on] == s, len(rates)) / np.maximum(np.bincount(key[on], None, len(rates)), 1)
    for name, want in (("all", None), ("model called it", True), ("model missed it", False)):
        hits, usual, other, none, wins, wins_other = [], [], [], [], [], []
        seen = set()
        i, s = np.nonzero(setup["stacked"] & (clean & test)[:, None])
        for a, b in zip(i, s):
            called = call[a, b] >= 0.5
            if (rows[a], b) in seen or (want is not None and called != want):
                continue
            seen.add((rows[a], b))
            hits.append(target[a] == b)
            usual.append(rates[key[a], b])
            none.append(target[a] == NOWHERE)
            other.append(target[a] not in (b, NOWHERE))
            (wins if hits[-1] else wins_other if other[-1] else []).append(won[a])
        print(f"{name:42s}{len(hits):8d}{np.mean(hits):10.1%}{np.mean(usual):9.1%}{np.mean(other):11.1%}{np.mean(none):10.1%}"
              f"{np.mean(wins):12.0%}{np.mean(wins_other):14.0%}")


def show_model(d, rows, probs, switch, stay):
    target, until = d["target"].astype(int), d["until"]
    print(f"\n{'test, right site while set on one':34s}" + "".join(f"{k:>18s}" for k in probs))
    for title, which in (("switching", switch), ("staying", stay)):
        for lo, hi in ((0, 6), (6, 12), (12, 20), (20, 60)):
            on = which & (until > lo) & (until <= hi)
            cells = [(p[on, :3].argmax(1) == target[on]).mean() for p in probs.values()]
            print(f"{f'{title}, {lo}-{hi} s before':34s}" + "".join(f"{c:18.1%}" for c in cells) + f"{on.sum():8d}")
    index = np.nonzero(switch)[0]
    leaving = index[np.unique(rows[index][::-1], return_index=True)[1] * -1 + len(index) - 1]
    print(f"\n{len(leaving)} test rounds with a switch, last moment set on the old site to showing up on the new one: "
          f"median {np.median(until[leaving]):.0f} s")
    for name, p in probs.items():
        lead = []
        for i in leaving:
            run = np.arange(i, i + int(np.ceil(until[i] / STEP_SECONDS)))
            wrong = np.nonzero(p[run, :3].argmax(1) != target[i])[0]
            start = wrong[-1] + 1 if len(wrong) else 0
            lead.append(until[run[start]] if start < len(run) else 0)
        lead = np.array(lead)
        print(f"{name}: settles on the new site before they show up in {np.mean(lead > 0):.0%}, by {np.median(lead[lead > 0]):.0f} s "
              f"at the median, 10+ s in {np.mean(lead >= 10):.0%}")


def show_odds(d, rows, on, site, outcome, probs):
    test = on & (d["round_split"][rows] == 2) & (outcome != NONE)
    print(f"\n{'test, chance of a switch while set':34s}{'moments':>9s}{'model says':>12s}{'happened':>10s}")
    for name, p in probs.items():
        leave = 1 - p[np.arange(len(rows)), site] / p[:, :3].sum(1)
        for lo, hi in ((0, .1), (.1, .2), (.2, .35), (.35, .5), (.5, 1.01)):
            here = test & (leave >= lo) & (leave < hi)
            if here.sum() > 50:
                switched = (outcome[here] == SWITCH).mean()
                print(f"{f'{name}, {lo:.0%}-{min(hi, 1):.0%}':34s}{here.sum():9d}{leave[here].mean():12.1%}{switched:10.1%}")


def names_of(d):
    with open(DATA_DIR / "val" / "series.csv", newline="", encoding="utf-8") as f:
        return {row["series_id"]: row for row in csv.DictReader(f)}


def show_examples(d, rows, picks, site, setup, call, full, count=6):
    series = names_of(d)
    letters = "ABC"
    for i in picks[:count]:
        r = rows[i]
        info = series[str(d["round_series"][r])]
        print(f"{info['teams']}, {info['event']}, {info['scheduled_start'][:10]}, {MAPS[d['round_map'][r]]} round {d['round_number'][r]}:",
              f"{d['time'][i]:.0f} s set on {letters[site[i]]}, defenders per site {setup['counts'][i].tolist()},",
              f"stack odds {[round(float(x), 2) for x in call[i]]}, site odds {[round(float(x), 2) for x in full[i]]},",
              f"{(d['health'][i, A] > 0).sum()}v{(d['health'][i, D] > 0).sum()}, showed up on {letters[d['target'][i]]} at",
              f"{d['time'][i] + d['until'][i]:.0f} s, attackers {'won' if d['round_attack_won'][r] else 'lost'}")


def main():
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    target, won = d["target"], d["round_attack_won"][rows]
    mid = mid_round(d)[0]
    setup = setup_table(d, rows)
    held, site, spike = set_toward(d, rows)
    on = held & mid & (d["until"] > 0)
    outcome = np.where(target == NOWHERE, NONE, np.where(target == site, STAY, SWITCH))

    ever, changed = np.unique(rows[on]), np.unique(rows[on & (outcome == SWITCH)])
    three = site_table()[1][d["round_map"]].all(1)
    print(f"set on a site mid-round without being there: {len(ever)} rounds; showed up somewhere else in {len(changed) / len(ever):.1%}, "
          f"two-site maps {(~three[changed]).sum() / (~three[ever]).sum():.1%}, three-site maps {three[changed].sum() / three[ever].sum():.1%}")

    call = np.load(OUT / "stacks_probs.npz")["stacks"]
    prior = map_prior(d)
    probs = {"all players": np.load(OUT / "gbm_full_probs.npy"), "defenders": np.load(OUT / "gbm_defenders_probs.npy"),
             "nearest site": nearest_site(d, *distances(d, "full", rows), prior, rows)}
    show_triggers(d, rows, on, site, spike, setup, outcome)
    show_payoff(d, rows, on, site, setup, outcome, won, call)
    show_stacks(d, rows, mid, setup, call, won)

    test = d["round_split"][rows] == 2
    show_model(d, rows, probs, on & test & (outcome == SWITCH), on & test & (outcome == STAY))
    show_odds(d, rows, on, site, outcome, {k: probs[k] for k in ("all players", "defenders")})

    index = np.arange(len(rows))
    stacked = on & test & setup["known"] & setup["stacked"][index, site]
    print("\nswitched off a stack")
    show_examples(d, rows, one_per_round(stacked & (outcome == SWITCH), rows)[::7], site, setup, call, probs["all players"])
    print("\nwalked into a stack the model called, and lost")
    show_examples(d, rows, one_per_round(stacked & (outcome == STAY) & ~won & (call[index, site] >= 0.5), rows)[::5], site, setup, call,
                  probs["all players"])


if __name__ == "__main__":
    main()
