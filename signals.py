import argparse
from math import factorial
from pathlib import Path

import lightgbm as lgb
import numpy as np
import torch

from baselines import OUT, inputs
from dataset import A, D, MAPS, N_SITES, NOWHERE, set_toward
from features import CLASSES, MAX_CASTS, STEP_SECONDS
from transformer import CLOSE, MODELS, NEAR, PLACE, States
from why import SIGNS, sign_of

WORDS = list(SIGNS)
SEEN, STAND, FIGHT, SMOKES, ABILITY, OWN_ABILITY, TEAM, PLAYERS, EARLIER, STATE, MONEY = range(len(WORDS))
ALIVE, CASTS, STARTS, HABIT = slice(14, 16), 16, slice(18, 22), slice(22, 26)
GAME = {STAND: [slice(1, 2)], TEAM: [slice(2, 6)], EARLIER: [slice(6, 14)], STATE: [slice(14, 17)],
        MONEY: [slice(24, 32), slice(41, 57)], FIGHT: [slice(32, 41)]}
SITE = {TEAM: slice(0, 1), PLAYERS: slice(1, 2), EARLIER: slice(2, 4), FIGHT: slice(7, 11)}
FROM_ATTACK, LOCATED = 11, 12
EARLY = 10.0


def donors(s, rounds, count, seed=0):
    g, d = np.random.default_rng(seed), s.d
    pool = np.nonzero(d["round_split"] == 0)[0]
    out = np.zeros((count, len(rounds)), int)
    for i, r in enumerate(rounds):
        alike = pool[d["round_map"][pool] == d["round_map"][r]]
        if len(alike) < 20:
            alike = np.setdiff1d(np.nonzero(d["round_map"] == d["round_map"][r])[0], [r])
        longer = alike[s.n[alike] >= s.n[r]]
        out[:, i] = g.choice(longer if len(longer) >= 20 else alike[np.argsort(-s.n[alike])[:20]], count)
    return out


def swap(own, other, swapped):
    out = dict(own)
    side = {SEEN: A, STAND: D}
    pick = lambda g: swapped[:, g]
    players, game, sites = own["players"].clone(), own["game"].clone(), own["sites"].clone()

    def take(into, source, where, on):
        into[where] = torch.where(on.reshape(-1, *[1] * (into.ndim - 1)), source[where], into[where])

    for g, who in side.items():
        take(players, other["players"], (slice(None), slice(None), who, PLACE), pick(g))
    take(players, other["players"], (slice(None), slice(None), slice(None), ALIVE), pick(STATE))
    take(players, other["players"], (slice(None), slice(None), A, slice(CASTS, CASTS + 1)), pick(ABILITY))
    take(players, other["players"], (slice(None), slice(None), D, slice(CASTS, CASTS + 1)), pick(OWN_ABILITY))
    take(players, other["players"], (slice(None), slice(None), slice(None), STARTS), pick(MONEY))
    take(players, other["players"], (slice(None), slice(None), slice(None), HABIT), pick(PLAYERS))
    players[..., PLACE] = players[..., PLACE] * (players[..., ALIVE.start, None] > 0)
    for g, parts in GAME.items():
        for part in parts:
            take(game, other["game"], (slice(None), slice(None), part), pick(g))
    for g, part in SITE.items():
        take(sites, other["sites"], (slice(None), slice(None), slice(None), part), pick(g))
    near = players[..., NEAR]
    sites[..., CLOSE] = torch.stack([near[:, :, A].sum(2), near[:, :, D].sum(2)], -1)
    out |= {"players": players, "game": game, "sites": sites}
    out["agents"] = torch.where(pick(STATE)[:, None], other["agents"], own["agents"])
    for name in ("past", "past_real"):
        out[name] = torch.where(pick(EARLIER).reshape(-1, *[1] * (own[name].ndim - 1)), other[name], own[name])

    def sign(b):
        attack, located = b["casts"][..., FROM_ATTACK] > 0, b["casts"][..., LOCATED] > 0
        return torch.where(attack, torch.where(located, SMOKES, ABILITY), OWN_ABILITY)

    index = torch.arange(len(swapped))[:, None, None]
    kept, came = ~swapped[index, sign(own)], swapped[index, sign(other)]
    out["casts"] = torch.cat([own["casts"], other["casts"]], 2)
    out["cast_name"] = torch.cat([own["cast_name"], other["cast_name"]], 2)
    out["cast_real"] = torch.cat([own["cast_real"] & kept, other["cast_real"] & came], 2)
    return out


def cut(b, T):
    out = {}
    for name in ("players", "game", "sites", "casts", "cast_name", "cast_real"):
        x = b[name][:, :T]
        out[name] = x if x.shape[1] == T else torch.cat([x, x[:, -1:].expand(-1, T - x.shape[1], *x.shape[2:])], 1)
    return out | {name: b[name] for name in ("agents", "maps", "exists", "past", "past_real")}


@torch.no_grad()
def run(model, s, rounds, others=None, swapped=None, size=64):
    out = [None] * len(rounds)
    order = np.argsort(s.n[rounds])
    for k in range(0, len(rounds), size):
        idx = order[k:k + size]
        own = s.batch(rounds[idx], "cpu")
        T = own["players"].shape[1]
        own = cut(own, T)
        if others is not None:
            own = swap(own, cut(s.batch(others[idx], "cpu"), T), swapped[idx])
        p = model(own)[0].softmax(-1).numpy()
        for i, q in zip(idx, p):
            out[i] = q[:s.n[rounds[i]]]
    return np.concatenate(out)


def only_sites(p):
    return p[:, :NOWHERE] / np.clip(p[:, :NOWHERE].sum(1, keepdims=True), 1e-9, None)


def loss(p, y):
    return -np.log(np.clip(only_sites(p)[np.arange(len(y)), y], 1e-6, None))


def right(p, y):
    return p[:, :NOWHERE].argmax(1) == y


def table(title, names, columns):
    print(f"\n{title:46s}" + "".join(f"{c:>22s}" for c in columns))
    for i in np.argsort(-np.array(list(columns.values())[0])[:, 0], kind="stable"):
        print(f"{names[i]:46s}" + "".join(f"{v[i][0]:>14.2f} +-{v[i][1]:5.2f}" for v in columns.values()))


def spread(values, rounds):
    ids, group = np.unique(rounds, return_inverse=True)
    total, n = np.bincount(group, values), np.bincount(group)
    mean = total.sum() / n.sum()
    return mean, 1.96 * np.sqrt(((total - mean * n) ** 2).sum()) / n.sum()


def overall(models, s, count, orders, seed, most):
    d, mid_all = s.d, s.mid.numpy()
    held, site, _ = set_toward(d, s.rows)
    turning = mid_all & held & (d["target"] != NOWHERE) & (site != d["target"])
    test = np.nonzero(d["round_split"] == 2)[0]
    sample = np.random.default_rng(seed).choice(test, min(most, len(test)), replace=False)
    rounds = np.union1d(sample, np.intersect1d(s.rows[turning], test))
    states = np.concatenate([np.arange(s.start[r], s.start[r] + s.n[r]) for r in rounds])
    y = d["target"][states].astype(int)
    shows = mid_all[states] & (y != NOWHERE) & np.isin(s.rows[states], sample)
    groups = {"mid-round": shows, "early": shows & (d["until"][states] >= EARLY), "switch": turning[states]}
    y3 = np.minimum(y, N_SITES - 1)
    for name, chance in models.items():
        base = chance(rounds, None, None)
        print(f"\n{name}: " + ", ".join(f"{g} right {right(base, y3)[on].mean():.1%}, loss {loss(base, y3)[on].mean():.3f}, "
                                        f"{on.sum()} moments in {len(np.unique(s.rows[states][on]))} rounds" for g, on in groups.items()), flush=True)
        columns = {}
        drop, hit = np.zeros((len(WORDS) + 1, len(states))), np.zeros((len(WORDS) + 1, len(states)))
        for other in donors(s, rounds, count, seed):
            for g in range(len(WORDS) + 1):
                swapped = np.zeros((len(rounds), len(WORDS)), bool)
                swapped[:, g if g < len(WORDS) else slice(None)] = True
                p = chance(rounds, other, swapped)
                drop[g] += (loss(p, y3) - loss(base, y3)) / count
                hit[g] += (right(base, y3).astype(float) - right(p, y3)) / count
        for g, on in groups.items():
            columns[f"{g} points lost"] = [tuple(100 * v for v in spread(hit[i][on], s.rows[states][on])) for i in range(len(WORDS) + 1)]
            columns[f"{g} loss x100"] = [tuple(100 * v for v in spread(drop[i][on], s.rows[states][on])) for i in range(len(WORDS) + 1)]
        table(f"{name}, one signal swapped", WORDS + ["everything"], columns)
        if not orders:
            continue
        gain, g_ = np.zeros((len(WORDS), len(states))), np.random.default_rng(seed + 1)
        for other in donors(s, rounds, orders, seed + 2):
            order = np.argsort(g_.random((len(rounds), len(WORDS))), 1)
            swapped = np.ones((len(rounds), len(WORDS)), bool)
            before = loss(chance(rounds, other, swapped), y3)
            for k in range(len(WORDS)):
                swapped[np.arange(len(rounds)), order[:, k]] = False
                after = loss(chance(rounds, other, swapped), y3)
                np.add.at(gain, (np.repeat(order[:, k], s.n[rounds]), np.arange(len(states))), (before - after) / orders)
                before = after
        columns = {}
        for g, on in groups.items():
            columns[f"{g} loss x100"] = [tuple(100 * v for v in spread(gain[i][on], s.rows[states][on])) for i in range(len(WORDS))]
        table(f"{name}, what each signal adds", WORDS, columns)


def one_round(models, s, r, site, count, seed):
    d, n = s.d, len(WORDS)
    subsets = ((np.arange(2 ** n)[:, None] >> np.arange(n)) & 1).astype(bool)
    size = subsets.sum(1)
    weight = np.array([factorial(k) * factorial(n - k - 1) / factorial(n) for k in range(n)])
    pool = donors(s, np.array([r]), count, seed)[:, 0]
    index = np.arange(s.start[r], s.start[r] + s.n[r])
    for name, chance in models.items():
        value = np.zeros((2 ** n, s.n[r]))
        for other in pool:
            p = chance(np.full(2 ** n, r), np.full(2 ** n, other), ~subsets)
            value += p[:, site].reshape(2 ** n, -1) / count
        signs = np.zeros((n, s.n[r]))
        for i in range(n):
            without = np.nonzero(~subsets[:, i])[0]
            signs[i] = (weight[size[without]][:, None] * (value[without + 2 ** i] - value[without])).sum(0)
        full = chance(np.array([r]), None, None)
        assert np.allclose(value[0] + signs.sum(0), full[:, site], atol=3e-3)
        times = [t for t in range(s.n[r]) if t == 0 or d["until"][index[t] - 1] > 0]
        print(f"\n{name}, chance of {CLASSES[site]} in points" + " " * 8 + "".join(f"{d['time'][index[t]]:5.0f}" for t in times))
        for c in range(N_SITES + 1):
            print(f"{CLASSES[c]:46s}" + "".join(f"{100 * full[t, c]:5.0f}" for t in times))
        print(f"{'other rounds on this map at the same time':46s}" + "".join(f"{100 * value[0, t]:5.0f}" for t in times))
        for i in np.argsort(-np.abs(signs[:, times]).max(1)):
            print(f"{WORDS[i]:46s}" + "".join(f"{100 * signs[i, t]:+5.0f}" for t in times), flush=True)


@torch.no_grad()
def one_by_one(model, s, r, site, times):
    d, b = s.d, cut(s.batch(np.array([r]), "cpu"), int(s.n[r]))
    full = model(b)[0].softmax(-1)[0, :, site].numpy()
    first, agents = s.d["round_cast_start"][r], d["round_agents"][r]
    lost = {}
    for p in range(10):
        c = dict(b, players=b["players"].clone(), sites=b["sites"].clone())
        c["players"][:, :, p, PLACE] = 0
        near = c["players"][..., NEAR]
        c["sites"][..., CLOSE] = torch.stack([near[:, :, A].sum(2), near[:, :, D].sum(2)], -1)
        lost[f"{'attacker' if p < 5 else 'defender'} {agents[p]}'s position"] = model(c)[0].softmax(-1)[0, :, site].numpy()
    index = s.start[r] + np.arange(s.n[r])
    which = first + d["n_casts"][index][:, None] - 1 - np.arange(MAX_CASTS)
    for cast in range(first, first + d["round_casts"][r]):
        c = dict(b, cast_real=b["cast_real"] & torch.from_numpy(which != cast)[None])
        side = "attacker" if d["cast_actor"][cast] < 5 else "defender"
        lost[f"{side} {agents[d['cast_actor'][cast]]} {d['cast_name'][cast]} at {d['cast_time'][cast]:.0f} s"] = \
            model(c)[0].softmax(-1)[0, :, site].numpy()
    for k in range(b["past_real"].shape[1]):
        real = b["past_real"].clone()
        real[:, k] = False
        lost[f"round {k + 1} back"] = model(dict(b, past_real=real))[0].softmax(-1)[0, :, site].numpy()
    for t in times:
        k = int(t / STEP_SECONDS)
        top = sorted(lost, key=lambda x: -abs(full[k] - lost[x][k]))[:8]
        print(f"\nhide one thing, {t:.0f} s, {CLASSES[site]} at {100 * full[k]:.0f}: "
              + ", ".join(f"{x} {100 * (full[k] - lost[x][k]):+.0f}" for x in top))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--names", nargs="*", default=["transformer_defenders_both"])
    parser.add_argument("--folder", type=Path, default=OUT)
    parser.add_argument("--gbm", action="store_true", help="add the simple model")
    parser.add_argument("--overall", action="store_true")
    parser.add_argument("--round", nargs=3, metavar=("SERIES", "MAP", "ROUND"))
    parser.add_argument("--times", type=float, nargs="+", default=[14, 16, 20, 28])
    parser.add_argument("--donors", type=int, default=3)
    parser.add_argument("--orders", type=int, default=0, help="random orders for what each signal adds, 0 skips it")
    parser.add_argument("--rounds", type=int, default=1500, help="test rounds to sample, rounds with a switch are always in")
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    s = States("defenders")
    assert s.players.shape[-1] == HABIT.stop and s.game.shape[-1] == 57 and s.sites.shape[-1] == 11 and s.casts.shape[-1] == 13
    nets, models = {}, {}
    for name in args.names:
        net = MODELS[name.split("_")[0]](**s.sizes, setup=False)
        net.load_state_dict(torch.load(args.folder / f"{name}.pt", map_location="cpu"))
        nets[name] = net.eval()
        models[name] = lambda rounds, others, swapped, net=net: run(
            net, s, rounds, others, None if swapped is None else torch.from_numpy(swapped))
    if args.gbm:
        x, names = inputs(s.d, "defenders")
        group, model = np.array([sign_of(n) for n in names]), lgb.Booster(model_file=str(args.folder / "gbm_defenders.txt"))
        assert model.feature_name() == names

        def simple(rounds, others, swapped):
            own = np.concatenate([np.arange(s.start[r], s.start[r] + s.n[r]) for r in rounds])
            if others is None:
                return model.predict(x[own])
            step = own - np.repeat(s.start[rounds], s.n[rounds])
            other = np.repeat(others, s.n[rounds])
            other = s.start[other] + np.minimum(step, s.n[other] - 1)
            return model.predict(np.where(np.repeat(swapped, s.n[rounds], 0)[:, group], x[other], x[own]))

        models["simple model"] = simple
    if args.overall:
        overall(models, s, args.donors, args.orders, args.seed, args.rounds)
    if args.round:
        series, name, number = args.round
        r = np.nonzero((s.d["round_series"] == series) & (s.d["round_map"] == MAPS.index(name)) & (s.d["round_number"] == int(number)))[0][0]
        site = int(s.d["round_label"][r])
        one_round(models, s, r, site, args.donors, args.seed)
        for name, net in nets.items():
            print(f"\n{name}")
            one_by_one(net, s, r, site, args.times)


if __name__ == "__main__":
    main()
