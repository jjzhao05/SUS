import numpy as np

from dataset import A, FAR, site_table
from features import MAX_CASTS, SLOTS_PER_SIDE

CELL = 1000.0
SMOKE_SECONDS, SMOKE_NEAR = 20.0, 3000.0
NEAREST = 500.0
AIMED = {"dark-cover": 8000.0, "ruse": 5500.0, "nebula-dissipate": 8000.0}
FORWARD = {"cloudburst": 1000.0, "cove": 1500.0, "cascade": 1500.0, "high-tide": 2500.0, "blaze": 1000.0, "fast-lane": 2000.0,
           "barrier-orb": 1000.0, "barrier-mesh": 1000.0}


def landings(d):
    sites, exists = site_table()
    m = np.repeat(d["round_map"], d["round_casts"])
    size = np.linalg.norm(d["cast_aim"], axis=1, keepdims=True)
    aim = d["cast_aim"] / np.maximum(size, 1e-6)
    names, which = np.unique(d["cast_name"], return_inverse=True)
    reach = np.array([AIMED.get(n, 0) for n in names])[which]
    ahead = np.array([FORWARD.get(n, 0) for n in names])[which]
    to_site = sites[m] - d["cast_xy"][:, None]
    along = np.clip((to_site * aim[:, None]).sum(-1), NEAREST, np.maximum(reach, NEAREST)[:, None])
    miss = np.where(exists[m], np.linalg.norm(to_site - along[..., None] * aim[:, None], axis=-1), np.inf)
    ahead = np.where(reach > 0, along[np.arange(len(m)), miss.argmin(1)], ahead)
    spot = d["cast_xy"] + aim * ahead[:, None]
    return (np.floor(spot / CELL) + 0.5) * CELL, (ahead > 0) & (size[:, 0] > 0)


def smokes(d, rows, who):
    sites, exists = site_table()
    m, index = d["round_map"][rows], np.arange(len(rows))
    spot, seen = landings(d)
    seen &= (d["cast_actor"] < SLOTS_PER_SIDE) == (who == A)
    back = d["n_casts"][:, None] - 1 - np.arange(MAX_CASTS)
    cast = np.minimum(d["round_cast_start"][rows][:, None] + np.maximum(back, 0), len(seen) - 1)
    age = d["time"][index][:, None] - d["cast_time"][cast]
    on = (back >= 0) & seen[cast]
    gap = np.linalg.norm(spot[cast][:, :, None] - sites[m][:, None], axis=-1)
    gap = np.where(on[..., None] & exists[m][:, None], gap, FAR)
    lit = np.where((age < SMOKE_SECONDS)[..., None], gap, FAR)
    return np.stack([(lit < SMOKE_NEAR).sum(1), lit.min(1), (gap < SMOKE_NEAR).sum(1)], 2)
