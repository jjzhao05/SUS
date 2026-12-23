import csv

import numpy as np

from baselines import OUT, cast_toward, map_prior, nearest_site, distances, recent_casts
from dataset import A, D, FAR, MAPS, N_SITES, NEVER, load, mid_round, site_table
from features import DATA_DIR, NO_PLANT, STEP_SECONDS
from stacks import setup_table

SET_DISTANCE, SET_MARGIN, SET_STEPS = 4000.0, 1000.0, 3
JUST_BEFORE = 6.0
STAY, SWITCH, NONE = range(3)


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
    print(f"\n{'just before, while set on a site':34s}{'rounds':>8s}{'switch':>9s}{'without':>9s}{'no plant':>10s}{'without':>9s}")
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
    print(f"\n{'first such moment in each round':42s}{'rounds':>8s}" + "".join(f"{n:>13s}{'won':>7s}" for n in ("stayed", "switched", "no plant")))
    for name, mask in groups.items():
        i = one_per_round(mask, rows)
        cells = [(outcome[i] == k, won[i][outcome[i] == k]) for k in (STAY, SWITCH, NONE)]
        print(f"{name:42s}{len(i):8d}" + "".join(f"{a.mean():13.1%}{w.mean() if len(w) else 0:7.0%}" for a, w in cells))


def show_stacks(d, rows, mid, setup, call, won):
    label, m = d["round_label"], d["round_map"][rows]
    test, real = d["round_split"][rows] == 2, setup["real"]
    alive = np.stack([(d["health"][:, who] > 0).sum(1) for who in (A, D)], 1)
    ahead = np.sign(alive[:, 0] - alive[:, 1]) + 1
    clean = mid & setup["known"]
    print(f"\n{'test rounds with a stack mid-round':42s}{'rounds':>8s}{'hit it':>9s}{'usually':>9s}{'hit other':>11s}{'no plant':>10s}"
          f"{'won if hit':>12s}{'won if other':>14s}")
    key = (m * 100 + np.minimum(d["time"] // 20, 4).astype(int) * 10 + ahead)
    rates = np.zeros((key.max() + 1, N_SITES))
    for s in range(N_SITES):
        on = clean & ~setup["stacked"][:, s] & real[:, s]
        rates[:, s] = np.bincount(key[on], label[rows][on] == s, len(rates)) / np.maximum(np.bincount(key[on], None, len(rates)), 1)
    for name, want in (("all", None), ("model called it", True), ("model missed it", False)):
        hits, usual, other, none, wins, wins_other = [], [], [], [], [], []
        seen = set()
        i, s = np.nonzero(setup["stacked"] & (clean & test)[:, None])
        for a, b in zip(i, s):
            called = call[a, b] >= 0.5
            if (rows[a], b) in seen or (want is not None and called != want):
                continue
            seen.add((rows[a], b))
            r = rows[a]
            hits.append(label[r] == b)
            usual.append(rates[key[a], b])
            none.append(label[r] == NO_PLANT)
            other.append(label[r] not in (b, NO_PLANT))
            (wins if hits[-1] else wins_other if other[-1] else []).append(won[a])
        print(f"{name:42s}{len(hits):8d}{np.mean(hits):9.1%}{np.mean(usual):9.1%}{np.mean(other):11.1%}{np.mean(none):10.1%}"
              f"{np.mean(wins):12.0%}{np.mean(wins_other):14.0%}")


def show_model(d, rows, probs, switched, stayed, left_at, label):
    left = d["round_plant_time"][rows] - d["time"]
    index = np.arange(len(rows))
    print(f"\n{'test, right site':34s}" + "".join(f"{k:>18s}" for k in probs))
    for title, which in (("switched", switched), ("stayed", stayed)):
        for lo in (30, 20, 15, 10, 6, 2):
            on = which[rows] & (left > lo) & (left <= lo + STEP_SECONDS)
            cells = [(p[on, :3].argmax(1) == label[rows][on]).mean() for p in probs.values()]
            print(f"{f'{title}, {lo}-{lo + 2:.0f} s before the plant':34s}" + "".join(f"{c:18.1%}" for c in cells) + f"{on.sum():8d}")
    moment = left_at[np.nonzero(switched)[0]]
    print(f"\n{len(moment)} switches in test, last moment set on the old site to the plant: "
          f"median {np.median(left[moment]):.0f} s")
    for step in (0, 1, 2, 3, 5):
        i = moment + step
        i = i[(rows[np.minimum(i, len(rows) - 1)] == rows[moment])]
        cells = [(p[i, :3].argmax(1) == label[rows[i]]).mean() for p in probs.values()]
        odds = [(p[i, label[rows[i]]] / p[i, :3].sum(1)).mean() for p in probs.values()]
        print(f"{f'{step * 2} s after that moment':34s}" + "".join(f"{f'{c:.0%} (odds {o:.0%})':>18s}" for c, o in zip(cells, odds)))
    for name, p in probs.items():
        lead = []
        for r in np.nonzero(switched)[0]:
            run = np.arange(d["round_start"][r], d["round_start"][r] + d["round_n"][r])
            right = p[run, :3].argmax(1) == label[r]
            wrong = np.nonzero(~right)[0]
            start = wrong[-1] + 1 if len(wrong) else 0
            lead.append(left[run[start]] if start < len(run) else 0)
        lead = np.array(lead)
        print(f"{name}: settles on the new site a median {np.median(lead):.0f} s before the plant, "
              f"10+ s in {np.mean(lead >= 10):.0%}, never in {np.mean(lead == 0):.0%}")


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


def show_examples(d, rows, picks, site, setup, call, full, label, count=6):
    series = names_of(d)
    letters = "ABC"
    for i in picks[:count]:
        r = rows[i]
        info = series[str(d["round_series"][r])]
        print(f"{info['teams']}, {info['event']}, {info['scheduled_start'][:10]}, {MAPS[d['round_map'][r]]} round {d['round_number'][r]}:",
              f"{d['time'][i]:.0f} s set on {letters[site[i]]}, defenders per site {setup['counts'][i].tolist()},",
              f"stack odds {[round(float(x), 2) for x in call[i]]}, site odds {[round(float(x), 2) for x in full[i]]},",
              f"{(d['health'][i, A] > 0).sum()}v{(d['health'][i, D] > 0).sum()}, planted {letters[label[r]]} at",
              f"{d['round_plant_time'][r]:.0f} s, attackers {'won' if d['round_attack_won'][r] else 'lost'}")


def main():
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    label, won = d["round_label"], d["round_attack_won"][rows]
    mid = mid_round(d)[0]
    setup = setup_table(d, rows)
    held, site, spike = set_toward(d, rows)
    on = held & mid
    outcome = np.where(label[rows] == NO_PLANT, NONE, np.where(label[rows] == site, STAY, SWITCH))

    planted = label != NO_PLANT
    changed, ever = np.zeros(len(label), bool), np.zeros(len(label), bool)
    changed[rows[on & (outcome == SWITCH)]] = True
    ever[rows[on]] = True
    print(f"set on a site mid-round: {ever.mean():.0%} of rounds; of those with a plant, {changed[ever & planted].mean():.1%} switched, "
          f"{changed.sum()} rounds")
    three = site_table()[1][d["round_map"]].all(1)
    print(f"two-site maps {changed[ever & planted & ~three].mean():.1%}, three-site maps {changed[ever & planted & three].mean():.1%}")
    wins = d["round_attack_won"]
    print(f"attackers won: switched and planted {wins[changed].mean():.1%}, stayed and planted {wins[ever & planted & ~changed].mean():.1%}")

    call = np.load(OUT / "stacks_probs.npz")["stacks"]
    prior = map_prior(d)
    probs = {"all players": np.load(OUT / "gbm_full_probs.npy"), "defenders": np.load(OUT / "gbm_defenders_probs.npy"),
             "nearest site": nearest_site(d, *distances(d, "full", rows), prior, rows)}
    show_triggers(d, rows, on, site, spike, setup, outcome)
    show_payoff(d, rows, on, site, setup, outcome, won, call)
    show_stacks(d, rows, mid, setup, call, won)

    test = d["round_split"] == 2
    left_at = np.zeros(len(label), int)
    left_at[rows[on & (outcome == SWITCH)]] = np.nonzero(on & (outcome == SWITCH))[0]
    show_model(d, rows, probs, changed & test, ever & planted & ~changed & test, left_at, label)
    show_odds(d, rows, on, site, outcome, {k: probs[k] for k in ("all players", "defenders")})

    index = np.arange(len(rows))
    stacked = on & test[rows] & setup["known"] & setup["stacked"][index, site]
    print("\nswitched off a stack")
    show_examples(d, rows, one_per_round(stacked & (outcome == SWITCH), rows)[::7], site, setup, call, probs["all players"], label)
    print("\nwalked into a stack the model called, and lost")
    show_examples(d, rows, one_per_round(stacked & (outcome == STAY) & ~won & (call[index, site] >= 0.5), rows)[::5], site, setup, call,
                  probs["all players"], label)


if __name__ == "__main__":
    main()
