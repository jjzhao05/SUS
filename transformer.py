import argparse
import json
import math
import os
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from baselines import OUT, cast_toward, count_scores, map_prior, player_tendency, recent_casts, scores, tendency
from dataset import A, D, MAPS, N_SITES, NEVER, arrivals, buy_types, load, mid_round, rotations, site_table
from features import (AT_SITE, BUYS, ELSEWHERE, FOCUS_WEIGHT, HIDE_SHARE, HIDE_STEPS, MAX_CASTS, MOST, N_SLOTS, N_STEPS,
                      PARTS, PAST_ROUNDS, PATH_SECONDS, SLOTS_PER_SIDE, STEP_SECONDS)
from gru import SiteGRU
from history import economy, past_rounds
from landings import landings
from metrics import show, show_counts
from rotations import MOVERS, rotation_report
from stacks import report, seen_this_game, setup_table

UNIT = 5000.0
PATH_WEIGHT = 0.3
COUNT_WEIGHT = 0.3
ROTATE_WEIGHT = 1.0
VIEWS = ["full", "defenders", "attackers"]
TEST_BATCHES = 20
PLACE, NEAR, CLOSE = slice(0, 14), slice(9, 12), slice(5, 7)
WARMUP, LOWEST_RATE = 0.1, 0.05
PLAYERS, ROUND, SITES = slice(0, N_SLOTS), N_SLOTS, slice(N_SLOTS + 1, N_SLOTS + 1 + N_SITES)
TRACKS = N_SLOTS + 1 + N_SITES


def destinations(d, rows):
    sites, exists = site_table()
    m = d["round_map"][rows]
    dist = np.linalg.norm(d["xy"][:, A, None] - sites[m][:, None], axis=-1)
    dist = np.where(exists[m][:, None], dist, np.inf)
    now = np.where(dist.min(2) < AT_SITE, dist.argmin(2), ELSEWHERE)
    now = np.where(d["health"][:, A] > 0, now, -1)
    ahead = np.arange(len(rows)) + int(PATH_SECONDS / STEP_SECONDS)
    inside = ahead < (d["round_start"] + d["round_n"])[rows]
    later = np.where(inside[:, None], now[np.minimum(ahead, len(rows) - 1)], -1)
    return now, np.where(now >= 0, later, -1)


class States:
    def __init__(self, view, parts=PARTS):
        d = load()
        self.d, self.parts, R = d, parts, len(d["round_n"])
        rows = np.repeat(np.arange(R), d["round_n"])
        sites, exists = site_table()
        m = d["round_map"]
        own, theirs = view != "defenders", view != "attackers"
        self.setup = setup_table(d, rows) if view == "attackers" else None
        prior = map_prior(d)
        real = exists[m[rows]]

        alive = d["health"] > 0
        xy, age, health = d["xy"].copy(), np.repeat(d["age"][:, None], N_SLOTS, 1), d["health"] / 100
        carrier = d["spike"][:, None] == np.arange(N_SLOTS)
        starts = d["round_starts"] / np.array([5000, 5000, 50, 1])
        casts = d["casts"] / 3
        if not own:
            xy[:, A], age[:, A] = d["seen_xy"][:, A], d["seen_age"][:, A]
            health[:, A], carrier = 0, np.zeros_like(carrier)
            starts[:, A, :3] = 0
        if not theirs:
            xy[:, D], age[:, D] = d["seen_xy"][:, D], d["seen_age"][:, D]
            health[:, D], casts[:, D], age[:, A] = 0, 0, 0
            starts[:, D, :3] = 0
        known = alive & (age < NEVER)
        rel = (xy[:, :, None] - sites[m[rows]][:, None]) / UNIT * real[:, None, :, None]
        dist = np.linalg.norm(rel, axis=-1)
        near = np.exp(-dist * 2) * real[:, None]
        habit = np.zeros((R, N_SLOTS, 4))
        if "players" in parts:
            habit[:, A] = player_tendency(d, prior)
            if self.setup:
                habit[:, D, :N_SITES] = self.setup["player"]
        self.players = self.flat(
            np.concatenate([rel.reshape(len(rows), N_SLOTS, 6), dist, near], 2) * known[..., None],
            np.stack([known, np.minimum(age, 60) / 20 * known, alive, health, casts, carrier], 2),
            starts[rows], habit[rows])

        tend = tendency(d, prior)
        buys = np.zeros((R, 2, len(BUYS)))
        if "buys" in parts:
            buys = np.eye(len(BUYS))[buy_types(d)]
            buys[:, 0] *= own
            buys[:, 1] *= theirs
        spike = (d["spike_xy"][:, None] - sites[m[rows]]) / UNIT * real[..., None] * own
        fought = (d["since_fight"] < NEVER) & ("lulls" in parts)
        fight = (d["fight_xy"][:, None] - sites[m[rows]]) / UNIT * real[..., None] * fought[:, None, None]
        since = np.stack([fought, np.minimum(d["since_fight"], 60) / 20 * fought, d["killed"] & fought], 1)
        self.mid = torch.from_numpy(mid_round(d)[0])
        last = d["round_game_last"][:, None] == np.arange(4)
        self.game = self.flat(
            d["time"][:, None] / 50, d["age"][:, None] / 10 * theirs, tend[rows], d["round_game_past"][rows] / 5, last[rows],
            d["round_score"][rows] / 12, np.minimum(d["round_number"][rows][:, None], 25) / 12,
            spike.reshape(len(rows), 6), ((d["spike"] < 0) & own)[:, None], buys.reshape(R, -1)[rows],
            fight.reshape(len(rows), 6), since, economy(d, view)[rows] if "economy" in parts else np.zeros((len(rows), 0)))
        self.past = None
        if "history" in parts:
            general, where, there = past_rounds(d, view)
            self.past = torch.from_numpy(np.concatenate([general, where.reshape(*general.shape[:2], -1)], 2))
            self.past_real = torch.from_numpy(there)

        close = np.stack([near[:, who].copy() * known[:, who, None] for who in (A, slice(SLOTS_PER_SIDE, None))], 1).sum(2)
        self.sites = self.flat(
            tend[rows, :N_SITES, None], habit[:, A, :N_SITES].mean(1)[rows][..., None],
            (d["round_game_past"][rows, :N_SITES] / 5)[..., None], last[rows, :N_SITES][..., None],
            np.linalg.norm(spike, axis=-1)[..., None], close.transpose(0, 2, 1),
            np.linalg.norm(fight, axis=-1)[..., None], np.repeat(since[:, None], N_SITES, 1),
            self.setup_inputs(rows, alive[:, D]) if self.setup else np.zeros((len(rows), N_SITES, 0)))

        cm = np.repeat(m, d["round_casts"])
        attack = d["cast_actor"] < SLOTS_PER_SIDE
        placed = np.where(attack, own, theirs)[:, None]
        self.cast_shown, spots, located = attack | theirs, d["cast_xy"], placed
        if "visible" in parts:
            spot, seen = landings(d)
            self.cast_shown = self.cast_shown | seen
            spots, located = np.where(placed, spots, spot), placed | seen[:, None]
        rel = (spots[:, None] - sites[cm]) / UNIT * exists[cm][..., None]
        self.casts = self.flat(
            rel.reshape(len(cm), 6) * located, d["cast_aim"] * placed, cast_toward(d) * placed, attack[:, None], located)
        train_cast = np.repeat(d["round_split"] == 0, d["round_casts"])
        abilities = {a: i + 1 for i, a in enumerate(sorted(set(d["cast_name"][train_cast])))}
        self.cast_name = torch.tensor([abilities.get(a, 0) for a in d["cast_name"]])
        self.cast_time = torch.from_numpy(d["cast_time"])

        agents = {a: i + 1 for i, a in enumerate(sorted(set(d["round_agents"][d["round_split"] == 0].ravel())))}
        self.agents = torch.tensor([[agents.get(a, 0) for a in r] for r in d["round_agents"]])
        self.sizes = dict(n_player=self.players.shape[-1], n_game=self.game.shape[-1], n_site=self.sites.shape[-1],
                          n_cast=self.casts.shape[-1] + 1, n_past=self.past.shape[-1] if "history" in parts else 0,
                          n_agents=len(agents) + 1, n_abilities=len(abilities) + 1)
        self.maps, self.target = torch.from_numpy(m).long(), torch.from_numpy(d["target"]).long()
        self.arrivals, self.trusted = (torch.from_numpy(x) for x in arrivals(d, rows))
        self.rotating, self.sure = (torch.from_numpy(x) for x in rotations(d, rows, MOVERS[view]))
        self.exists = torch.from_numpy(exists[m])
        self.now, later = destinations(d, rows)
        self.later = torch.from_numpy(later)
        self.n, self.start = d["round_n"], d["round_start"]
        self.rows, self.steps = rows, np.arange(len(rows)) - d["round_start"][rows]

    def setup_inputs(self, rows, alive):
        d, t = self.d, self.setup
        unseen = alive & (d["seen_age"][:, D] == NEVER)
        habit = t["player"][rows]
        return np.stack([
            t["needed"] / 3, t["usual"] @ np.arange(MOST + 1) / 3, t["team"][rows] * alive.sum(1)[:, None] / 3,
            (habit * alive[..., None]).sum(1) / 3, (habit * unseen[..., None]).sum(1) / 3,
            (t["near"] & ~alive[..., None]).sum(1) / 3, seen_this_game(d, t["near"])[rows] / 5], -1) * t["real"][..., None]

    @staticmethod
    def flat(*parts):
        return torch.from_numpy(np.concatenate(parts, -1).astype(np.float16))

    @staticmethod
    def hide(out):
        players, R, T = out["players"], *out["players"].shape[:2]
        blocks = torch.rand(R, T // HIDE_STEPS + 2, N_SLOTS) < HIDE_SHARE
        first = torch.randint(HIDE_STEPS, (R, 1)) + torch.arange(T)
        hidden = blocks[torch.arange(R)[:, None], first // HIDE_STEPS]
        players[..., PLACE] = players[..., PLACE] * ~hidden[..., None]
        near = players[..., NEAR]
        out["sites"][..., CLOSE] = torch.stack([near[:, :, A].sum(2), near[:, :, D].sum(2)], -1)

    def batch(self, idx, device, training=False):
        T = int(self.n[idx].max())
        mask = np.arange(T) < self.n[idx][:, None]
        states = self.start[idx][:, None] + np.minimum(np.arange(T), self.n[idx][:, None] - 1)
        out = {name: getattr(self, name)[states].float() for name in ("players", "game", "sites")}
        if training and "hiding" in self.parts:
            self.hide(out)
        real_steps = torch.from_numpy(mask)
        out |= {"mask": real_steps, "agents": self.agents[idx], "maps": self.maps[idx],
                "exists": self.exists[idx], "target": self.target[states], "later": self.later[states],
                "arrivals": self.arrivals[states].long(), "trusted": self.trusted[states] & real_steps[..., None],
                "rotating": self.rotating[states].float(), "sure": self.sure[states] & real_steps[..., None],
                "weight": torch.where(self.mid[states] & ("focus" in self.parts), FOCUS_WEIGHT, 1.0)}
        if self.past is not None:
            out |= {"past": self.past[idx], "past_real": self.past_real[idx]}
        if self.setup:
            trusted = self.setup["real"] & self.setup["known"][:, None]
            out |= {"counts": torch.from_numpy(self.setup["counts"][states]).long(),
                    "stacked": torch.from_numpy(self.setup["stacked"][states]).float(),
                    "trusted": torch.from_numpy(trusted[states] & mask[..., None])}
        if "utility" in self.parts:
            first = np.repeat(self.d["round_cast_start"][idx], T)
            cast, real = recent_casts(self.d, first, states.ravel())
            cast = np.minimum(cast, len(self.cast_time) - 1).reshape(len(idx), T, MAX_CASTS)
            real &= self.cast_shown[cast].reshape(real.shape)
            age = torch.from_numpy(self.d["time"][states])[..., None] - self.cast_time[cast]
            out["casts"] = torch.cat([self.casts[cast].float(), age[..., None].float() / 20], -1)
            out["cast_name"], out["cast_real"] = self.cast_name[cast], torch.from_numpy(real.reshape(cast.shape))
        return {name: x.to(device) for name, x in out.items()}


def mlp(n, d):
    return nn.Sequential(nn.Linear(n, d), nn.GELU(), nn.Linear(d, d))


class Attention(nn.Module):
    def __init__(self, d, heads, dropout):
        super().__init__()
        self.heads, self.dropout = heads, dropout
        self.norm, self.qkv, self.out = nn.LayerNorm(d), nn.Linear(d, 3 * d), nn.Linear(d, d)

    def forward(self, x, causal=False, real=None):
        N, L, d = x.shape
        q, k, v = self.qkv(self.norm(x)).reshape(N, L, 3, self.heads, -1).permute(2, 0, 3, 1, 4)
        mask = None if real is None else real[:, None, None]
        y = F.scaled_dot_product_attention(q, k, v, attn_mask=mask, is_causal=causal)
        return F.dropout(self.out(y.transpose(1, 2).reshape(N, L, d)), self.dropout, self.training)


class SiteTransformer(nn.Module):
    def __init__(self, n_player, n_game, n_site, n_cast, n_past, n_agents, n_abilities, parts=PARTS, setup=False,
                 d=96, heads=4, blocks=3, dropout=0.15):
        super().__init__()
        self.setup, self.site_head, self.path_head = setup, setup or "sites" in parts, "paths" in parts and not setup
        self.player, self.game, self.site, self.cast = (mlp(n, d) for n in (n_player, n_game, n_site, n_cast))
        self.agent, self.ability = nn.Embedding(n_agents, d), nn.Embedding(n_abilities, d)
        self.map, self.side = nn.Embedding(len(MAPS), d), nn.Embedding(2, d)
        self.place = nn.Embedding(len(MAPS) * N_SITES, d)
        for e in (self.agent, self.ability, self.map, self.side, self.place):
            nn.init.normal_(e.weight, std=0.1)
        angles = torch.arange(N_STEPS)[:, None] * torch.exp(torch.arange(0, d, 2) * (-math.log(1000.0) / d))
        self.register_buffer("position", torch.cat([angles.sin(), angles.cos()], -1), persistent=False)
        self.blocks = nn.ModuleList(
            nn.ModuleDict({"time": Attention(d, heads, dropout), "entity": Attention(d, heads, dropout),
                           "ffn": nn.Sequential(nn.LayerNorm(d), nn.Linear(d, 4 * d), nn.GELU(), nn.Dropout(dropout),
                                                nn.Linear(4 * d, d))}) for _ in range(blocks))
        self.norm = nn.Sequential(nn.LayerNorm(d), nn.Dropout(dropout))
        self.score, self.head = nn.Linear(d, 1), nn.Linear(d, 1 if self.site_head else 4)
        self.path = nn.Linear(d, 4) if self.path_head else None
        self.counts = nn.Linear(d, MOST + 3 if setup else MOST + 2) if self.site_head else None
        self.past = mlp(n_past, d) if n_past else None
        self.ago = nn.Embedding(PAST_ROUNDS, d) if n_past else None
        if n_past:
            nn.init.normal_(self.ago.weight, std=0.1)

    def forward(self, b):
        B, T = b["players"].shape[:2]
        device = b["players"].device
        side = (torch.arange(N_SLOTS, device=device) >= SLOTS_PER_SIDE).long()
        tokens = [self.player(b["players"]) + (self.agent(b["agents"]) + self.side(side))[:, None],
                  self.game(b["game"])[:, :, None]]
        real = [torch.ones(B, T, N_SLOTS + 1, dtype=torch.bool, device=device)]
        if self.site_head:
            place = self.place(b["maps"][:, None] * N_SITES + torch.arange(N_SITES, device=device))
            tokens.append(self.site(b["sites"]) + place[:, None])
            real.append(b["exists"][:, None].expand(B, T, N_SITES))
        tracks = sum(t.shape[2] for t in tokens)
        if "casts" in b:
            tokens.append(self.cast(b["casts"]) + self.ability(b["cast_name"]))
            real.append(b["cast_real"])
        if self.past is not None:
            past = self.past(b["past"]) + self.ago.weight
            tokens.append(past[:, None].expand(B, T, -1, -1))
            real.append(b["past_real"][:, None].expand(B, T, -1))
        x = torch.cat(tokens, 2) + self.map(b["maps"])[:, None, None] + self.position[:T, None]
        real = torch.cat(real, 2).reshape(B * T, -1)

        for block in self.blocks:
            y = x[:, :, :tracks].transpose(1, 2).reshape(B * tracks, T, -1)
            y = block["time"](y, causal=True).reshape(B, tracks, T, -1).transpose(1, 2)
            x = torch.cat([x[:, :, :tracks] + y, x[:, :, tracks:]], 2)
            x = x + block["entity"](x.reshape(B * T, x.shape[2], -1), real=real).reshape(x.shape)
            x = x + block["ffn"](x)
        x = self.norm(x[:, :, :tracks])
        if self.setup:
            return self.counts(x[:, :, SITES]), None, None
        logits = self.head(x[:, :, ROUND])
        if self.site_head:
            logits = torch.cat([self.score(x[:, :, SITES])[..., 0], logits], -1)
        allowed = F.pad(b["exists"], (0, 1), value=True)
        paths = self.path(x[:, :, A]).masked_fill(~allowed[:, None, None], -1e4) if self.path_head else None
        counts = self.counts(x[:, :, SITES]) if self.site_head else None
        return logits.masked_fill(~allowed[:, None], -1e4), paths, counts


MODELS = {"transformer": SiteTransformer, "gru": SiteGRU}


def batches(s, rounds, size, device, shuffle=False):
    n = s.n[rounds].astype(float)
    if shuffle:
        n += np.random.uniform(-3, 3, len(n))
    groups = np.array_split(rounds[np.argsort(n)], max(len(rounds) // size, 1))
    if shuffle:
        np.random.shuffle(groups)
    for idx in groups:
        yield idx, s.batch(idx, device, training=shuffle)


@torch.no_grad()
def predict(model, s, rounds):
    model.eval()
    out = np.zeros((len(s.n), N_STEPS, *((N_SITES, MOST + 3) if model.setup else (4 + N_SITES * (MOST + 2),))), np.float32)
    for idx, b in batches(s, rounds, 256, next(model.parameters()).device):
        logits, _, counts = model(b)
        logits = logits.float()
        if model.setup:
            p = torch.cat([logits[..., :-2].softmax(-1), logits[..., -2:].sigmoid()], -1)
        else:
            p = logits.softmax(-1)
            if counts is not None:
                counts = counts.float()
                p = torch.cat([p, torch.cat([counts[..., :-1].softmax(-1), counts[..., -1:].sigmoid()], -1).flatten(2)], -1)
        out[idx, :p.shape[1], ..., :p.shape[-1]] = p.cpu().numpy()
    return out[s.rows, s.steps]


def rotation_loss(b, logits):
    on = b["sure"]
    weight = b["weight"][..., None].expand(on.shape)[on]
    return (F.binary_cross_entropy_with_logits(logits[on], b["rotating"][on], reduction="none") * weight).sum() / weight.sum()


def loss_fn(model, b):
    logits, paths, counts = model(b)
    if model.setup:
        on = b["trusted"]
        weight = b["weight"][..., None].expand(on.shape)[on]
        each = F.cross_entropy(logits[on][:, :-2], b["counts"][on], reduction="none")
        each = each + F.binary_cross_entropy_with_logits(logits[on][:, -2], b["stacked"][on], reduction="none")
        return (each * weight).sum() / weight.sum() + ROTATE_WEIGHT * rotation_loss(b, logits[..., -1])
    each, weight = F.cross_entropy(logits[b["mask"]], b["target"][b["mask"]], reduction="none"), b["weight"][b["mask"]]
    loss = (each * weight).sum() / weight.sum()
    if paths is not None:
        on = (b["later"] >= 0) & b["mask"][..., None]
        loss = loss + PATH_WEIGHT * F.cross_entropy(paths[on], b["later"][on])
    if counts is not None:
        on = b["trusted"]
        weight = b["weight"][..., None].expand(on.shape)[on]
        each = F.cross_entropy(counts[on][:, :-1], b["arrivals"][on], reduction="none")
        loss = loss + COUNT_WEIGHT * (each * weight).sum() / weight.sum()
        loss = loss + ROTATE_WEIGHT * rotation_loss(b, counts[..., -1])
    return loss


def rotation_odds(prob, setup):
    return prob[..., -1] if setup else prob[:, 4:].reshape(len(prob), N_SITES, -1)[..., -1]


def mid_loss(model, s, rounds):
    prob, on = predict(model, s, rounds), np.isin(s.rows, rounds) & s.mid.numpy()
    sure, moved = s.sure.numpy()[on], s.rotating.numpy()[on]
    rotating = rotation_odds(prob, model.setup)[on][sure]
    rotating = np.where(moved[sure], rotating, 1 - rotating)
    rotation = -np.log(np.clip(rotating, 1e-6, None)).mean() if s.setup or model.counts is not None else 0
    if s.setup is None:
        return float(-np.log(np.clip(prob[on, s.target.numpy()[on]], 1e-6, None)).mean() + rotation)
    i, site = np.nonzero(s.setup["real"] & (on & s.setup["known"])[:, None])
    right = prob[i, site, s.setup["counts"][i, site]]
    call = np.where(s.setup["stacked"][i, site], prob[i, site, -2], 1 - prob[i, site, -2])
    return float(-np.log(np.clip(right, 1e-6, None)).mean() - np.log(np.clip(call, 1e-6, None)).mean() + rotation)


def save(what, path):
    fresh = path.with_name(f"{path.name}.new")
    torch.save(what, fresh)
    os.replace(fresh, path)


@torch.no_grad()
def path_accuracy(model, s, rounds):
    model.eval()
    right, still, moved = [], [], []
    for idx, b in batches(s, rounds, 256, next(model.parameters()).device):
        guess = model(b)[1].argmax(-1).cpu().numpy()
        mask, later = b["mask"].cpu().numpy(), b["later"].cpu().numpy()
        now = np.full(later.shape, -1)
        on_rows = np.isin(s.rows, idx)
        place = np.empty(len(s.n), int)
        place[idx] = np.arange(len(idx))
        now[place[s.rows[on_rows]], s.steps[on_rows]] = s.now[on_rows]
        on = (later >= 0) & mask[..., None]
        right.append((guess == later)[on])
        still.append((now == later)[on])
        moved.append((guess == later)[on & (now != later)])
    return tuple(float(np.concatenate(x).mean()) for x in (right, still, moved))


def learning_rate(done):
    if done < WARMUP:
        return LOWEST_RATE + (1 - LOWEST_RATE) * done / WARMUP
    return LOWEST_RATE + (1 - LOWEST_RATE) * (1 + math.cos(math.pi * min((done - WARMUP) / (1 - WARMUP), 1))) / 2


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--view", choices=VIEWS, default="full")
    parser.add_argument("--model", choices=list(MODELS), default="transformer")
    parser.add_argument("--without", choices=PARTS, nargs="+", default=[], help="inputs to leave out")
    parser.add_argument("--name", help="file name under data/models, default <model>_<view>")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--patience", type=int, default=8, help="epochs without a better val loss before stopping, 0 for never")
    parser.add_argument("--dropout", type=float, default=0.3)
    parser.add_argument("--decay", type=int, default=20, help="epoch at which the learning rate reaches its lowest")
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--threads", type=int, help="CPU threads, default all")
    parser.add_argument("--test", action="store_true", help="a few batches of the longest rounds, to check that it runs")
    parser.add_argument("--cpu", action="store_true", help="run without a graphics card")
    parser.add_argument("--fresh", action="store_true", help="start over instead of continuing an unfinished run")
    args = parser.parse_args()
    if args.threads:
        torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    if not args.cpu and not torch.cuda.is_available():
        parser.error(f"no CUDA graphics card found by PyTorch {torch.__version__} (built for CUDA {torch.version.cuda}), "
                     "fix the install or driver, or add --cpu to run on the CPU")
    device = "cpu" if args.cpu else "cuda"
    print(f"running on {'the CPU' if args.cpu else torch.cuda.get_device_name()}", flush=True)
    amp = torch.autocast(device, dtype=torch.float16, enabled=device == "cuda")
    parts = [p for p in PARTS if p not in args.without]
    path = OUT / f"{args.name or f'{args.model}_{args.view}'}{'_test' * args.test}.pt"
    resume = path.with_name(f"{path.stem}_resume.pt")
    path.parent.mkdir(parents=True, exist_ok=True)

    s = States(args.view, parts)
    split = s.d["round_split"]
    fit, val = np.nonzero(split == 0)[0], np.nonzero(split == 1)[0]
    check = np.sort(np.random.default_rng(0).permutation(fit)[:len(val)])
    epoch_batches = max(len(fit) // args.batch, 1)
    if args.test:
        fit = fit[np.argsort(-s.n[fit], kind="stable")[:TEST_BATCHES * args.batch]]
        val, check, args.epochs, args.fresh = val[:256], check[:256], 1, True
    model = MODELS[args.model](**s.sizes, parts=parts, setup=s.setup is not None, dropout=args.dropout).to(device)
    decay = [p for p in model.parameters() if p.ndim > 1]
    rest = [p for p in model.parameters() if p.ndim <= 1]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.05}, {"params": rest, "weight_decay": 0.0}], lr=args.lr)
    steps = min(args.decay, args.epochs) * max(len(fit) // args.batch, 1)
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda step: learning_rate(step / steps))
    scaler = torch.amp.GradScaler(device, enabled=device == "cuda")
    print(f"{path.stem}: {sum(p.numel() for p in model.parameters()):,} parameters on {device}, inputs {parts}", flush=True)

    kept = ("model", "view", "seed", "epochs", "batch", "lr", "patience", "dropout", "decay")
    settings = {name: getattr(args, name) for name in kept}
    settings |= {"parts": parts, "target": "show-up and rotations"}
    first, best, best_epoch = 0, math.inf, 0
    if resume.exists() and not args.fresh:
        saved = torch.load(resume, map_location="cpu", weights_only=False)
        if saved["settings"] != settings:
            parser.error(f"{resume.name} is from a run with other settings, add --fresh to start over")
        for part, name in ((model, "model"), (opt, "opt"), (sched, "sched"), (scaler, "scaler")):
            part.load_state_dict(saved[name])
        first, best, best_epoch = saved["epoch"], saved["best"], saved["best_epoch"]
        np.random.set_state(saved["numpy"])
        torch.set_rng_state(saved["torch"])
        if device == "cuda" and saved["cuda"] is not None:
            torch.cuda.set_rng_state(saved["cuda"])
        print(f"continuing after epoch {first}", flush=True)

    for epoch in range(first, args.epochs):
        if args.patience and epoch - best_epoch >= args.patience:
            print(f"stopped early, no better val loss for {args.patience} epochs", flush=True)
            break
        model.train()
        start = time.perf_counter()
        for _, b in batches(s, fit, args.batch, device, shuffle=True):
            with amp:
                loss = loss_fn(model, b)
            opt.zero_grad()
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            sched.step()
        if device == "cuda":
            torch.cuda.synchronize()
        trained = time.perf_counter() - start
        train_loss, val_loss = mid_loss(model, s, check), mid_loss(model, s, val)
        if not math.isfinite(train_loss + val_loss):
            raise RuntimeError("the loss is not a number")
        print(f"epoch {epoch + 1}/{args.epochs}: mid-round loss train {train_loss:.3f}, val {val_loss:.3f}, "
              f"{time.perf_counter() - start:.0f}s", flush=True)
        if val_loss < best:
            best, best_epoch = val_loss, epoch + 1
            save(model.state_dict(), path)
        save({"settings": settings, "epoch": epoch + 1, "best": best, "best_epoch": best_epoch,
              "model": model.state_dict(), "opt": opt.state_dict(), "sched": sched.state_dict(), "scaler": scaler.state_dict(), "numpy": np.random.get_state(),
              "torch": torch.get_rng_state(), "cuda": torch.cuda.get_rng_state() if device == "cuda" else None}, resume)

    if args.test:
        path.unlink()
        resume.unlink()
        memory = f", {torch.cuda.max_memory_allocated() / 1e9:.1f} GB of graphics memory" if device == "cuda" else ""
        print(f"test passed on {device}{memory}, at most {trained / TEST_BATCHES * epoch_batches / 60:.1f} min per epoch")
        return

    print(f"using epoch {best_epoch}, val {best:.3f}", flush=True)
    model.load_state_dict(torch.load(path, map_location=device))
    prob = predict(model, s, np.arange(len(split)))
    np.save(path.with_name(f"{path.stem}_probs.npy"), prob)
    if s.setup:
        report(s.d, s.rows, s.setup, {path.stem: prob[..., :-2]}, {path.stem: prob[..., -2]}, path.with_suffix(".json"))
        rotation = rotation_report(s.d, s.rows, args.view, {path.stem: prob[..., -1]})
        path.with_name(f"{path.stem}_rotations.json").write_text(json.dumps(rotation, indent=1))
        return
    counts = prob[:, 4:].reshape(len(prob), N_SITES, -1)[..., :-1]
    results = {name: scores(s.d, prob[:, :4], s.rows, name) for name in ("val", "test")}
    for name, table in results.items():
        print(f"\n{name}")
        show({path.stem: table})
        if model.counts is not None:
            print(f"\nattackers on each site in 10 s, mid-round, {name}")
            table["counts"] = count_scores(s.d, counts, s.rows, name)
            show_counts({path.stem: table["counts"]})
    if model.counts is not None:
        results["rotations"] = rotation_report(s.d, s.rows, args.view, {path.stem: rotation_odds(prob, False)})
    if model.path_head:
        test = np.nonzero(split == 2)[0]
        print("\nattackers' whereabouts in 10 s, test: model {:.1%}, nobody moves {:.1%}, model on those who change "
              "place {:.1%}".format(*path_accuracy(model, s, test)))
    path.with_suffix(".json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
