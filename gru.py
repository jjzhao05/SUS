import torch
import torch.nn as nn
import torch.nn.functional as F

from dataset import MAPS, N_SITES
from features import MOST, N_SLOTS, PARTS, SLOTS_PER_SIDE


class SiteGRU(nn.Module):
    def __init__(self, n_player, n_game, n_site, n_cast, n_past, n_agents, n_abilities, parts=PARTS, setup=False,
                 d=208, small=24, past=32, dropout=0.15):
        super().__init__()
        self.setup, self.path_head = setup, "paths" in parts and not setup
        self.map, self.agent = nn.Embedding(len(MAPS), small), nn.Embedding(n_agents, 4)
        self.ability = nn.Embedding(n_abilities, small)
        self.cast = nn.Sequential(nn.Linear(n_cast + small, d // 4), nn.GELU())
        self.past = nn.GRU(n_past, past, batch_first=True) if n_past else None
        inputs = N_SLOTS * (n_player + 4) + n_game + N_SITES * (n_site + 1) + small
        inputs += (d // 4 if "utility" in parts else 0) + (past if n_past else 0)
        self.inputs = nn.Sequential(nn.Linear(inputs, d), nn.GELU(), nn.Dropout(dropout))
        self.gru = nn.GRU(d, d, batch_first=True)
        self.norm = nn.Sequential(nn.LayerNorm(d), nn.Dropout(dropout))
        self.head = None if setup else nn.Linear(d, N_SITES + 1)
        self.counts = nn.Linear(d, N_SITES * (MOST + 2 if setup else MOST + 1))
        self.path = nn.Linear(d, SLOTS_PER_SIDE * (N_SITES + 1)) if self.path_head else None

    def forward(self, b):
        B, T = b["players"].shape[:2]

        def each_step(x):
            return x.reshape(B, 1, -1).expand(B, T, -1)

        x = [b["players"].flatten(2), each_step(self.agent(b["agents"])), b["game"], b["sites"].flatten(2),
             each_step(b["exists"].float()), each_step(self.map(b["maps"]))]
        if "casts" in b:
            casts = self.cast(torch.cat([b["casts"], self.ability(b["cast_name"])], -1))
            x.append((casts * b["cast_real"][..., None]).sum(2) / 4)
        if self.past is not None:
            order = (b["past"] * b["past_real"][..., None]).flip(1)
            x.append(each_step(self.past(order)[0][:, -1]))
        x = self.norm(self.gru(self.inputs(torch.cat(x, -1)))[0])
        counts = self.counts(x).reshape(B, T, N_SITES, -1)
        if self.setup:
            return counts, None, None
        allowed = F.pad(b["exists"], (0, 1), value=True)
        paths = None
        if self.path_head:
            paths = self.path(x).reshape(B, T, SLOTS_PER_SIDE, -1).masked_fill(~allowed[:, None, None], -1e4)
        return self.head(x).masked_fill(~allowed[:, None], -1e4), paths, counts
