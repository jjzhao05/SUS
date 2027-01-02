import numpy as np

from dataset import A, FAR, site_table
from features import MAX_CASTS, SLOTS_PER_SIDE

CELL = 1000.0
SMOKE_SECONDS, SMOKE_NEAR = 20.0, 3000.0
NEAREST = 500.0
AIMED = {"dark-cover": 8000.0, "ruse": 5500.0, "nebula-dissipate": 8000.0}
FORWARD = {"cloudburst": 1000.0, "cove": 1500.0, "cascade": 1500.0, "high-tide": 2500.0, "blaze": 1000.0, "fast-lane": 2000.0,
           "barrier-orb": 1000.0, "barrier-mesh": 1000.0}
SPOTTED = ("dark-cover",)
GRID_CELL, GRID_HALF, GRID_SIZE = 150.0, 16500.0, 220
STEPS = np.arange(800.0, 8000.0, 75.0)
TURNS = 16
MOST_SPOTS, FEWEST_CASTS, FEWEST_SHARE, SPOT_GAP = 30, 15, 0.01, 700.0


def along_across(xy, aim, points):
    to = points - xy[:, None]
    return (to * aim[:, None]).sum(-1), np.abs(to[..., 0] * aim[:, None, 1] - to[..., 1] * aim[:, None, 0])


def find_spots(xy, aim):
    points = xy[:, None] + aim[:, None] * STEPS[None, :, None]
    cell = np.clip(((points + GRID_HALF) / GRID_CELL).astype(int), 0, GRID_SIZE - 1)
    cell = cell[..., 0] * GRID_SIZE + cell[..., 1]
    turn = ((np.arctan2(aim[:, 1], aim[:, 0]) + np.pi) / (2 * np.pi) * TURNS).astype(int) % TURNS
    first = np.ones(cell.shape, bool)
    first[:, 1:] = cell[:, 1:] != cell[:, :-1]
    centre = (np.arange(GRID_SIZE) + 0.5) * GRID_CELL - GRID_HALF
    free, left = np.ones(GRID_SIZE * GRID_SIZE, bool), np.ones(len(xy), bool)
    spots, sizes = [], []
    for _ in range(MOST_SPOTS):
        keys = (turn[:, None] * GRID_SIZE * GRID_SIZE + cell)[first & left[:, None]]
        votes = np.bincount(keys, minlength=TURNS * GRID_SIZE * GRID_SIZE).reshape(TURNS, GRID_SIZE, GRID_SIZE).astype(float)
        votes = sum(np.roll(votes, (i, j), (1, 2)) * (0.5 if i else 1) * (0.5 if j else 1)
                    for i in (-1, 0, 1) for j in (-1, 0, 1))
        best = int((np.sqrt(votes).sum(0).ravel() * free).argmax())
        spot = np.array([centre[best // GRID_SIZE], centre[best % GRID_SIZE]])
        along, across = along_across(xy, aim, spot[None])
        take = left & (along[:, 0] > STEPS[0]) & (along[:, 0] < STEPS[-1]) & (across[:, 0] < 200 + 0.07 * along[:, 0])
        if take.sum() < max(FEWEST_CASTS, FEWEST_SHARE * len(xy)):
            break
        spots.append(spot)
        sizes.append(take.sum())
        left &= ~take
        free &= ((centre[:, None] - spot[0]) ** 2 + (centre[None, :] - spot[1]) ** 2 >= SPOT_GAP ** 2).ravel()
    return np.array(spots).reshape(-1, 2), np.array(sizes)


def nearest_spots(xy, aim, spots, sizes):
    along, across = along_across(xy, aim, spots[None])
    wide = 150 + 0.06 * along
    fits = (along > 500) & (along < STEPS[-1]) & (across < 2.5 * wide)
    score = np.where(fits, sizes * np.exp(-0.5 * (across / np.maximum(wide, 1)) ** 2), 0)
    return spots[score.argmax(1)], score.max(1) > 0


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
    landed = (np.floor(spot / CELL) + 0.5) * CELL
    attack = d["cast_actor"] < SLOTS_PER_SIDE
    aimed = size[:, 0] > 0
    for name in SPOTTED:
        for where in np.unique(m):
            for side in (True, False):
                rows = np.nonzero((d["cast_name"] == name) & (m == where) & (attack == side) & aimed)[0]
                if len(rows) == 0:
                    continue
                spots, sizes = find_spots(d["cast_xy"][rows], aim[rows])
                if len(spots) == 0:
                    continue
                found, fits = nearest_spots(d["cast_xy"][rows], aim[rows], spots, sizes)
                landed[rows[fits]] = found[fits]
    return landed, (ahead > 0) & aimed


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
