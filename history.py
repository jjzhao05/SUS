import numpy as np

from dataset import D, N_SITES, NEVER, at_site, mid_round, setups
from features import HALF_ROUNDS, NO_PLANT, PAST_ROUNDS, PISTOL_ROUNDS, SLOTS_PER_SIDE, WIN_TYPES

START_CREDITS, OVERTIME_CREDITS = 800, 5000
WIN_CREDITS, LOSS_CREDITS, SURVIVED_LOSS_CREDITS = 3000, (1900, 2400, 2900), 1000
PLANT_CREDITS, KILL_CREDITS = 300, 200
ELIMINATED, EXPLODED, _, EXPIRED = range(len(WIN_TYPES))


def half(number):
    return np.where(number <= HALF_ROUNDS, 0, np.where(number <= 2 * HALF_ROUNDS, 1, number))


def games(d):
    found = {}
    for r in np.argsort(d["round_number"], kind="stable"):
        found.setdefault(d["round_game"][r], []).append(r)
    return found.values()


def mean_setups(d):
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    near, known = setups(d, rows)
    on = known & mid_round(d)[0]
    total, n = np.zeros((len(d["round_n"]), N_SITES)), np.zeros(len(d["round_n"]))
    np.add.at(total, rows[on], near[on].sum(1))
    np.add.at(n, rows[on], 1)
    return total / np.maximum(n, 1)[:, None], n > 0


def fights_by_site(d):
    last = d["round_start"] + d["round_n"] - 1
    ends = {name: d[name][last] for name in ("seen_xy", "seen_age")}
    return at_site(d, ends["seen_xy"][:, D], ends["seen_age"][:, D] < NEVER, np.arange(len(last)))[1].sum(1)


def past_rounds(d, view):
    R = len(d["round_n"])
    setup, setup_known = mean_setups(d)
    fights = fights_by_site(d)
    teams, number, label = d["round_teams"], d["round_number"], d["round_label"]
    loadout = d["round_starts"][:, :, 0].reshape(R, 2, SLOTS_PER_SIDE).mean(2) / 5000
    left = d["round_left"].reshape(R, 2, SLOTS_PER_SIDE).sum(2) / SLOTS_PER_SIDE
    planted = d["round_plant"] != NO_PLANT
    general, where = np.zeros((R, PAST_ROUNDS, 19), np.float32), np.zeros((R, PAST_ROUNDS, N_SITES, 4), np.float32)
    there = np.zeros((R, PAST_ROUNDS), bool)
    for game in games(d):
        for i, r in enumerate(game):
            for k, q in enumerate(game[max(i - PAST_ROUNDS, 0):i][::-1]):
                same = teams[q][0] == teams[r][0]
                ours, side = (0, 1) if same else (1, 0), 1 if same else -1
                shown = np.array([view != "defenders", view != "attackers"])
                saw_setup = setup_known[q] and shown[0 if ours[0] == 1 else 1]
                there[r, k] = True
                general[r, k] = [
                    1, same, (number[r] - number[q]) / PAST_ROUNDS, half(number[r]) == half(number[q]),
                    d["round_attack_won"][q] == same, *(d["round_win_type"][q] == np.arange(len(WIN_TYPES))),
                    planted[q], d["round_plant_time"][q] / 100 if planted[q] else 0, d["round_first_kill"][q][0] * side,
                    *left[q][list(ours)], *(loadout[q][list(ours)] * shown), number[q] in PISTOL_ROUNDS, saw_setup, fights[q].sum() / 5]
                where[r, k] = np.stack([label[q] == np.arange(N_SITES), d["round_first_kill"][q][1] == np.arange(N_SITES),
                                        fights[q] / 5, setup[q] / 3 * saw_setup], 1)
    return general, where, there


def economy(d, view):
    R = len(d["round_n"])
    number, starts = d["round_number"], d["round_starts"].reshape(-1, 2, SLOTS_PER_SIDE, d["round_starts"].shape[-1])
    left = d["round_left"].reshape(R, 2, SLOTS_PER_SIDE).sum(2)
    out = np.zeros((R, 16), np.float32)
    shown = np.array([view != "defenders", view != "attackers"])
    for game in games(d):
        streak = {}
        for i, r in enumerate(game):
            q = game[i - 1] if i else None
            teams = list(d["round_teams"][r])
            opens = q is None or half(number[q]) != half(number[r])
            if opens:
                streak = dict.fromkeys(teams, 0)
            credits, kept = np.full(2, OVERTIME_CREDITS if number[r] > 2 * HALF_ROUNDS else START_CREDITS, float), np.zeros(2)
            spent = np.zeros(2)
            if not opens:
                planted, how = d["round_plant"][q] != NO_PLANT, d["round_win_type"][q]
                for side, team in enumerate(teams):
                    won = d["round_attack_won"][q] == (side == 0)
                    streak[team] = 0 if won else streak[team] + 1
                    alive = left[q, side]
                    lost = LOSS_CREDITS[min(max(streak[team], 1), len(LOSS_CREDITS)) - 1]
                    cheap = (side == 0 and how == EXPIRED) or (side == 1 and how == EXPLODED)
                    if cheap:
                        lost = (alive * SURVIVED_LOSS_CREDITS + (SLOTS_PER_SIDE - alive) * lost) / SLOTS_PER_SIDE
                    kills = SLOTS_PER_SIDE - left[q, 1 - side]
                    credits[side] = (WIN_CREDITS if won else lost) + KILL_CREDITS * kills / SLOTS_PER_SIDE + PLANT_CREDITS * (planted and side == 0)
                    kept[side] = alive
                    spent[side] = starts[q, side, :, 0].mean()
            out[r] = [opens, number[r] - number[q] if q is not None and not opens else 0, *credits / 3000, *kept / SLOTS_PER_SIDE,
                      *(min(streak[t], 3) / 3 for t in teams), *(starts[r, :, :, 1].mean(1) / 5000 * shown),
                      *(starts[r, :, :, 1].min(1) / 5000 * shown), *(spent / 5000 * shown),
                      *((credits + kept / SLOTS_PER_SIDE * spent) / 5000 * shown)]
    return out
