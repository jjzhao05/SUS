"""Factorized transformer that predicts the site hit from the round so far.

The CS2 movement model with a new output. One example is a round, with a state every 2 s
and up to 26 tokens per state: ten players, the round, the map's sites and the latest 12
ability casts. Each block runs

    time attention    every player, round and site token over its own past (causal)
    entity attention  all tokens of the same state
    feed-forward

so one pass predicts at every state of the round. Mid-round, from first contact
until the attackers commit, is what the model is for: those states weigh more in training,
and val loss on them picks the epoch. Instead of six paths, the output is P(A), P(B), P(C),
P(no plant). The CS2 report found that ranking the options was the weak
spot, so each site is an option with its own token, and one shared head scores them all:
what the model learns about a site on Ascent also trains the sites of Haven and Lotus.
The site is one decision of the whole team. A second output asks where each attacker will be
in 10 s (at A, B, C or elsewhere), so the model also learns whose moves show the plan.

Cast tokens take part in entity attention only, like the grenades of the CS2 model.

Usage:
    python transformer.py                                # all positions known
    python transformer.py --view defenders               # what the defense learned from fights
    python transformer.py --without utility sites        # switch inputs off, see features.PARTS
"""

import argparse
import json
import math
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from baselines import A, OUT, cast_toward, map_prior, player_tendency, recent_casts, scores, tendency
from dataset import MAPS, NEVER, buy_types, load, mid_round, site_table
from features import (AT_SITE, BUYS, ELSEWHERE, FOCUS_WEIGHT, MAX_CASTS, N_SLOTS, N_STEPS, PARTS, PATH_SECONDS, SLOTS_PER_SIDE,
                      STEP_SECONDS)
from metrics import show

UNIT = 5000.0  # positions are fed in units of 50 m
N_SITES = 3
PATH_WEIGHT = 0.3  # of the attackers' destinations in the loss
PLAYERS, ROUND, SITES = slice(0, N_SLOTS), N_SLOTS, slice(N_SLOTS + 1, N_SLOTS + 1 + N_SITES)
TRACKS = N_SLOTS + 1 + N_SITES  # the tokens that get time attention


def destinations(d, rows):
    """[state, 5] where each attacker is now and PATH_SECONDS later, -1 if dead or the round is over by then."""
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
    """Every state as flat tensors, cut into padded batches of rounds by batch()."""

    def __init__(self, view, parts=PARTS):
        d = load()
        self.d, self.parts, R = d, parts, len(d["round_n"])
        rows = np.repeat(np.arange(R), d["round_n"])
        sites, exists = site_table()
        m = d["round_map"]
        full = view == "full"
        prior = map_prior(d)
        real = exists[m[rows]]

        # Players, relative to the sites of their map.
        alive = d["health"] > 0
        xy, age, health = d["xy"].copy(), np.repeat(d["age"][:, None], N_SLOTS, 1), d["health"] / 100
        carrier = d["spike"][:, None] == np.arange(N_SLOTS)
        starts = d["round_starts"] / np.array([5000, 5000, 50, 1])
        if not full:
            xy[:, A], age[:, A] = d["seen_xy"][:, A], d["seen_age"][:, A]
            health[:, A], carrier = 0, np.zeros_like(carrier)
            starts[:, A, :3] = 0
        known = alive & (age < NEVER)
        rel = (xy[:, :, None] - sites[m[rows]][:, None]) / UNIT * real[:, None, :, None]
        dist = np.linalg.norm(rel, axis=-1)
        near = np.exp(-dist * 2) * real[:, None]
        habit = np.zeros((R, N_SLOTS, 4))
        if "players" in parts:
            habit[:, A] = player_tendency(d, prior)
        self.players = self.flat(
            np.concatenate([rel.reshape(len(rows), N_SLOTS, 6), dist, near], 2) * known[..., None],
            np.stack([known, alive, health, np.minimum(age, 60) / 20 * known, d["casts"] / 3, carrier], 2),
            starts[rows], habit[rows])

        # The round.
        tend = tendency(d, prior)
        buys = np.zeros((R, 2, len(BUYS)))
        if "buys" in parts:
            buys = np.eye(len(BUYS))[buy_types(d)]
            buys[:, 0] *= full
        spike = (d["spike_xy"][:, None] - sites[m[rows]]) / UNIT * real[..., None] * full
        # The last fight: how long ago (for the round and every site) and where, relative to the sites.
        fought = (d["since_fight"] < NEVER) & ("lulls" in parts)
        fight = (d["fight_xy"][:, None] - sites[m[rows]]) / UNIT * real[..., None] * fought[:, None, None]
        since = np.stack([fought, np.minimum(d["since_fight"], 60) / 20 * fought, d["killed"] & fought], 1)
        self.mid = torch.from_numpy(mid_round(d)[0])
        last = d["round_game_last"][:, None] == np.arange(4)
        self.game = self.flat(
            d["time"][:, None] / 50, d["age"][:, None] / 10, tend[rows], d["round_game_past"][rows] / 5, last[rows],
            d["round_score"][rows] / 12, np.minimum(d["round_number"][rows][:, None], 25) / 12,
            spike.reshape(len(rows), 6), ((d["spike"] < 0) & full)[:, None], buys.reshape(R, -1)[rows],
            fight.reshape(len(rows), 6), since)

        # Each site: its share of what the team and its players did before, and who is near it.
        close = np.stack([near[:, who].copy() * known[:, who, None] for who in (A, slice(SLOTS_PER_SIDE, None))], 1).sum(2)
        self.sites = self.flat(
            tend[rows, :N_SITES, None], habit[:, A, :N_SITES].mean(1)[rows][..., None],
            (d["round_game_past"][rows, :N_SITES] / 5)[..., None], last[rows, :N_SITES][..., None],
            np.linalg.norm(spike, axis=-1)[..., None], close.transpose(0, 2, 1),
            np.linalg.norm(fight, axis=-1)[..., None], np.repeat(since[:, None], N_SITES, 1))

        # Ability casts, one row per cast. The defenders hear an attacker's cast but don't place it.
        cm = np.repeat(m, d["round_casts"])
        attack = d["cast_actor"] < SLOTS_PER_SIDE
        placed = (full | ~attack)[:, None]
        rel = (d["cast_xy"][:, None] - sites[cm]) / UNIT * exists[cm][..., None]
        self.casts = self.flat(
            rel.reshape(len(cm), 6) * placed, d["cast_aim"] * placed, cast_toward(d) * placed, attack[:, None], placed)
        train_cast = np.repeat(d["round_split"] == 0, d["round_casts"])
        abilities = {a: i + 1 for i, a in enumerate(sorted(set(d["cast_name"][train_cast])))}  # 0 = new since training
        self.cast_name = torch.tensor([abilities.get(a, 0) for a in d["cast_name"]])
        self.cast_time = torch.from_numpy(d["cast_time"])

        agents = {a: i + 1 for i, a in enumerate(sorted(set(d["round_agents"][d["round_split"] == 0].ravel())))}
        self.agents = torch.tensor([[agents.get(a, 0) for a in r] for r in d["round_agents"]])
        self.sizes = dict(n_player=self.players.shape[-1], n_game=self.game.shape[-1], n_site=self.sites.shape[-1],
                          n_cast=self.casts.shape[-1] + 1, n_agents=len(agents) + 1, n_abilities=len(abilities) + 1)
        self.maps, self.label = torch.from_numpy(m).long(), torch.from_numpy(d["round_label"]).long()
        self.exists = torch.from_numpy(exists[m])
        self.now, later = destinations(d, rows)
        self.later = torch.from_numpy(later)
        self.n, self.start = d["round_n"], d["round_start"]
        self.rows, self.steps = rows, np.arange(len(rows)) - d["round_start"][rows]

    @staticmethod
    def flat(*parts):
        """Join features on the last axis in half precision (all rounds stay in memory)."""
        return torch.from_numpy(np.concatenate(parts, -1).astype(np.float16))

    def batch(self, idx, device):
        """Rounds idx, padded to the longest of them."""
        T = int(self.n[idx].max())
        mask = np.arange(T) < self.n[idx][:, None]
        states = self.start[idx][:, None] + np.minimum(np.arange(T), self.n[idx][:, None] - 1)
        out = {name: getattr(self, name)[states].float() for name in ("players", "game", "sites")}
        out |= {"mask": torch.from_numpy(mask), "agents": self.agents[idx], "maps": self.maps[idx],
                "exists": self.exists[idx], "label": self.label[idx], "later": self.later[states],
                "weight": torch.where(self.mid[states] & ("focus" in self.parts), FOCUS_WEIGHT, 1.0)}
        if "utility" in self.parts:
            first = np.repeat(self.d["round_cast_start"][idx], T)
            cast, real = recent_casts(self.d, first, states.ravel())
            cast = np.minimum(cast, len(self.cast_time) - 1).reshape(len(idx), T, MAX_CASTS)
            age = torch.from_numpy(self.d["time"][states])[..., None] - self.cast_time[cast]
            out["casts"] = torch.cat([self.casts[cast].float(), age[..., None].float() / 20], -1)
            out["cast_name"], out["cast_real"] = self.cast_name[cast], torch.from_numpy(real.reshape(cast.shape))
        return {name: x.to(device) for name, x in out.items()}


def mlp(n, d):
    return nn.Sequential(nn.Linear(n, d), nn.GELU(), nn.Linear(d, d))


class Attention(nn.Module):
    """Pre-norm self-attention. Padded states come after the real ones, so a causal mask is enough in time."""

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
    def __init__(self, n_player, n_game, n_site, n_cast, n_agents, n_abilities, parts=PARTS,
                 d=96, heads=4, blocks=3, dropout=0.15):
        super().__init__()
        self.site_head, self.path_head = "sites" in parts, "paths" in parts
        self.player, self.game, self.site, self.cast = (mlp(n, d) for n in (n_player, n_game, n_site, n_cast))
        self.agent, self.ability = nn.Embedding(n_agents, d), nn.Embedding(n_abilities, d)
        self.map, self.side = nn.Embedding(len(MAPS), d), nn.Embedding(2, d)
        self.place = nn.Embedding(len(MAPS) * N_SITES, d)  # what is particular to one site
        for e in (self.agent, self.ability, self.map, self.side, self.place):
            nn.init.normal_(e.weight, std=0.1)
        angles = torch.arange(N_STEPS)[:, None] * torch.exp(torch.arange(0, d, 2) * (-math.log(1000.0) / d))
        self.register_buffer("position", torch.cat([angles.sin(), angles.cos()], -1), persistent=False)
        self.blocks = nn.ModuleList(
            nn.ModuleDict({"time": Attention(d, heads, dropout), "entity": Attention(d, heads, dropout),
                           "ffn": nn.Sequential(nn.LayerNorm(d), nn.Linear(d, 4 * d), nn.GELU(), nn.Dropout(dropout),
                                                nn.Linear(4 * d, d))}) for _ in range(blocks))
        self.norm = nn.Sequential(nn.LayerNorm(d), nn.Dropout(dropout))
        # Shared scoring: one number per site token and one for "no plant". Otherwise four from the round token.
        self.score, self.head = nn.Linear(d, 1), nn.Linear(d, 1 if self.site_head else 4)
        self.path = nn.Linear(d, 4) if self.path_head else None

    def forward(self, b):
        """Site logits [round, step, 4] and each attacker's destination logits [round, step, 5, 4] (or None)."""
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
        x = torch.cat(tokens, 2) + self.map(b["maps"])[:, None, None] + self.position[:T, None]
        real = torch.cat(real, 2).reshape(B * T, -1)

        for block in self.blocks:
            y = x[:, :, :tracks].transpose(1, 2).reshape(B * tracks, T, -1)
            y = block["time"](y, causal=True).reshape(B, tracks, T, -1).transpose(1, 2)
            x = torch.cat([x[:, :, :tracks] + y, x[:, :, tracks:]], 2)
            x = x + block["entity"](x.reshape(B * T, x.shape[2], -1), real=real).reshape(x.shape)
            x = x + block["ffn"](x)
        x = self.norm(x[:, :, :tracks])
        logits = self.head(x[:, :, ROUND])
        if self.site_head:
            logits = torch.cat([self.score(x[:, :, SITES])[..., 0], logits], -1)
        allowed = F.pad(b["exists"], (0, 1), value=True)
        paths = self.path(x[:, :, A]).masked_fill(~allowed[:, None, None], -1e4) if self.path_head else None
        return logits.masked_fill(~allowed[:, None], -1e4), paths


def batches(s, rounds, size, device, shuffle=False):
    """Batches of rounds of similar length, so that little is padded."""
    n = s.n[rounds].astype(float)
    if shuffle:
        n += np.random.uniform(-3, 3, len(n))
    groups = np.array_split(rounds[np.argsort(n)], max(len(rounds) // size, 1))
    if shuffle:
        np.random.shuffle(groups)
    for idx in groups:
        yield idx, s.batch(idx, device)


@torch.no_grad()
def predict(model, s, rounds):
    """[state, 4] probabilities for the given rounds, zeros for the rest."""
    model.eval()
    out = np.zeros((len(s.label), N_STEPS, 4), np.float32)
    for idx, b in batches(s, rounds, 256, next(model.parameters()).device):
        p = model(b)[0].softmax(-1).float().cpu().numpy()
        out[idx, :p.shape[1]] = p
    return out[s.rows, s.steps]


def loss_fn(model, b):
    logits, paths = model(b)
    target = b["label"][:, None].expand(b["mask"].shape)
    each, weight = F.cross_entropy(logits[b["mask"]], target[b["mask"]], reduction="none"), b["weight"][b["mask"]]
    loss = (each * weight).sum() / weight.sum()
    if paths is not None:
        on = (b["later"] >= 0) & b["mask"][..., None]
        loss = loss + PATH_WEIGHT * F.cross_entropy(paths[on], b["later"][on])
    return loss


@torch.no_grad()
def path_accuracy(model, s, rounds):
    """Share of right destinations 10 s ahead: the model, assuming nobody moves, and the model on those who do."""
    model.eval()
    right, still, moved = [], [], []
    for idx, b in batches(s, rounds, 256, next(model.parameters()).device):
        guess = model(b)[1].argmax(-1).cpu().numpy()
        mask, later = b["mask"].cpu().numpy(), b["later"].cpu().numpy()
        now = np.full(later.shape, -1)
        on_rows = np.isin(s.rows, idx)
        place = np.empty(len(s.label), int)
        place[idx] = np.arange(len(idx))
        now[place[s.rows[on_rows]], s.steps[on_rows]] = s.now[on_rows]
        on = (later >= 0) & mask[..., None]
        right.append((guess == later)[on])
        still.append((now == later)[on])
        moved.append((guess == later)[on & (now != later)])
    return tuple(float(np.concatenate(x).mean()) for x in (right, still, moved))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--view", choices=["full", "defenders"], default="full")
    parser.add_argument("--without", choices=PARTS, nargs="+", default=[], help="inputs to leave out")
    parser.add_argument("--name", help="file name under data/models, default transformer_<view>")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--epochs", type=int, default=10)
    parser.add_argument("--patience", type=int, default=3, help="stop after this many epochs without a better mid-round val loss")
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--threads", type=int, help="CPU threads, default all")
    args = parser.parse_args()
    if args.threads:
        torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    amp = torch.autocast(device, dtype=torch.float16, enabled=device == "cuda")
    parts = [p for p in PARTS if p not in args.without]
    path = OUT / f"{args.name or f'transformer_{args.view}'}.pt"
    path.parent.mkdir(parents=True, exist_ok=True)

    s = States(args.view, parts)
    split = s.d["round_split"]
    fit, val = np.nonzero(split == 0)[0], np.nonzero(split == 1)[0]
    model = SiteTransformer(**s.sizes, parts=parts).to(device)
    decay = [p for p in model.parameters() if p.ndim > 1]
    rest = [p for p in model.parameters() if p.ndim <= 1]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.05}, {"params": rest, "weight_decay": 0.0}], lr=args.lr)
    total = args.epochs * max(len(fit) // args.batch, 1)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, args.lr, total_steps=total + 1, pct_start=0.1)
    scaler = torch.amp.GradScaler(device, enabled=device == "cuda")
    print(f"{path.stem}: {sum(p.numel() for p in model.parameters()):,} parameters on {device}, inputs {parts}", flush=True)

    best, since = math.inf, 0
    for epoch in range(args.epochs):
        model.train()
        start, losses = time.perf_counter(), []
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
            losses.append(loss.item())
        val_loss = scores(s.d, predict(model, s, val), s.rows, "val")["mid-round, all states"][4]
        print(f"epoch {epoch + 1}: train {np.mean(losses):.3f}, mid-round val {val_loss:.3f}, "
              f"{time.perf_counter() - start:.0f}s", flush=True)
        since += 1
        if val_loss < best:
            best, since = val_loss, 0
            torch.save(model.state_dict(), path)
        if since >= args.patience:
            break

    model.load_state_dict(torch.load(path, map_location=device))
    prob = predict(model, s, np.arange(len(split)))
    np.save(path.with_name(f"{path.stem}_probs.npy"), prob)
    results = {name: scores(s.d, prob, s.rows, name) for name in ("val", "test")}
    for name, table in results.items():
        print(f"\n{name}")
        show({path.stem: table})
    if model.path_head:
        test = np.nonzero(split == 2)[0]
        print("\nattackers' whereabouts in 10 s, test: model {:.1%}, nobody moves {:.1%}, model on those who change "
              "place {:.1%}".format(*path_accuracy(model, s, test)))
    path.with_suffix(".json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
