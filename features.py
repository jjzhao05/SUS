import os
from pathlib import Path

ROOT = Path(__file__).parent
DATA_DIR = Path(os.environ.get("STL_DATA_DIR", ROOT / "stl-hackathon-2026-grid-starter"))
PROCESSED_DIR = ROOT / "data" / "processed"

N_SLOTS = 10
SLOTS_PER_SIDE = 5
OFF_MAP = 30000.0
ROUND_SECONDS = 100.0

EVENT_KINDS = ["freeze_end", "ability", "damage", "kill", "spike_pickup", "spike_drop", "orb", "other"]
K = {name: i for i, name in enumerate(EVENT_KINDS)}

START_FEATURES = ["loadout", "money", "armor", "ult_ready"]

BUYS = ["pistol", "eco", "force", "full"]
ECO_BELOW, FULL_FROM = 2000, 4500
PISTOL_ROUNDS = (1, 13)

CAST_FEATURES = ["x", "y", "aim_x", "aim_y"]
MAX_CASTS = 12

PARTS = ["utility", "sites", "players", "buys", "paths", "lulls", "focus", "history", "economy", "visible", "hiding"]
HIDE_SHARE, HIDE_STEPS = 0.15, 5

COMMIT_DISTANCE = 2500.0
SET_DISTANCE, SET_MARGIN, SET_STEPS = 4000.0, 1000.0, 3
QUIET_SECONDS = 3.0
FOCUS_WEIGHT = 3.0
PATH_SECONDS = 10.0
AT_SITE = 3000.0
ELSEWHERE = 3

NO_PLANT = 3
MOST = 3
NOWHERE = 3
CLASSES = ["A", "B", "C", "nowhere"]
AHEAD_SECONDS = 10.0
ROTATE_SECONDS, SURE_SECONDS = 20.0, 4.0

WIN_TYPES = ["opponentEliminated", "bombExploded", "bombDefused", "timeExpired"]
PAST_ROUNDS = 5
HALF_ROUNDS = 12

SITE_XY = {
    "abyss": [(4300, -200), (-4425, -1175)],
    "ascent": [(6154, -6626), (-2344, -7549)],
    "bind": [(10748, 2664), (11108, -4831)],
    "breeze": [(4825, 6325), (6450, -5650)],
    "corrode": [(3458, -1825), (-2717, -1175)],
    "fracture": [(8126, 3374), (8178, -5942)],
    "haven": [(6309, -9226), (1885, -9231), (-2378, -9011)],
    "icebox": [(-6400, 3200), (1725, 2575)],
    "lotus": [(7736, 5557), (6368, 668), (6677, -4266)],
    "pearl": [(6614, 5570), (5800, -2850)],
    "split": [(6589, -6761), (-2167, -6265)],
    "summit": [(7675, 11600), (8550, 1375)],
    "sunset": [(1000, 3200), (-600, -5850)],
}

STEP_SECONDS = 2.0
N_STEPS = int(ROUND_SECONDS / STEP_SECONDS)
