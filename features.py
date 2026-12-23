"""Feature layout shared by build_dataset.py (writer) and dataset.py (reader).

GRID gives no fixed-rate track: every event carries the x/y of all ten players, so
one "step" here is one event of the live round, before the spike goes down.
"""

import os
from pathlib import Path

ROOT = Path(__file__).parent
DATA_DIR = Path(os.environ.get("STL_DATA_DIR", ROOT / "stl-hackathon-2026-grid-starter"))
PROCESSED_DIR = ROOT / "data" / "processed"  # built from the GRID data, so gitignored like it

N_SLOTS = 10  # slots 0-4 attack this round, 5-9 defend
SLOTS_PER_SIDE = 5
OFF_MAP = 30000.0  # Iso's ultimate moves two players about 50000 cm away; no map reaches 20000
ROUND_SECONDS = 100.0  # round clock, the spike has to be down before it runs out

# Event types kept as steps; anything else in the live round carries no new information.
EVENT_KINDS = ["freeze_end", "ability", "damage", "kill", "spike_pickup", "spike_drop", "orb", "other"]
K = {name: i for i, name in enumerate(EVENT_KINDS)}

# Per player, fixed for the round, read when freeze time ends.
START_FEATURES = ["loadout", "money", "armor", "ult_ready"]

# Buy types, by the average loadout value of a team's players when freeze time ends.
BUYS = ["pistol", "eco", "force", "full"]
ECO_BELOW, FULL_FROM = 2000, 4500
PISTOL_ROUNDS = (1, 13)

# Ability casts, joined from the ability supplement: where the caster stood and aimed.
CAST_FEATURES = ["x", "y", "aim_x", "aim_y"]
MAX_CASTS = 12  # a state shows the model this many of the latest casts

# Changes since the first version, each can be switched off to measure what it brings.
#   utility  the latest ability casts     sites  one token per site, scored with shared weights
#   players  the players' own history     buys   buy type of both teams
#   paths    also learn which site each attacker is heading to (an extra target, not an input)
#   lulls    how long ago and where the last fight was
#   focus    mid-round states weigh more in training, see COMMIT_DISTANCE
PARTS = ["utility", "sites", "players", "buys", "paths", "lulls", "focus"]

# Mid-round runs from first contact (the teams have traded damage) until the attackers commit to a
# site or plant. Guides describe it by those events, not by the clock: it begins "once the first
# duel happens" and lasts until "the final commitment" (boosteria.org/guides/play-mid-round-cs2-
# tactics-decision-making). What counts as committed is our choice: the spike and most of the living
# attackers within COMMIT_DISTANCE (cm) of the same site. A team that backs off is mid-round again.
# The model predicts all round long; this only says which moments weigh and score as mid-round.
COMMIT_DISTANCE = 2500.0
QUIET_SECONDS = 3.0  # a fight is over after this long without damage, the usual window for a trade kill
FOCUS_WEIGHT = 3.0
PATH_SECONDS = 10.0  # how far ahead an attacker's destination is read
AT_SITE = 3000.0  # within this distance (cm) an attacker counts as at the site
ELSEWHERE = 3  # destination class of an attacker at no site; 0, 1, 2 = A, B, C

NO_PLANT = 3  # label of a round that ends without a plant; 0, 1, 2 = A, B, C
CLASSES = ["A", "B", "C", "no plant"]

# Where the game puts each map's "Site" callouts (https://valorant-api.com/v1/maps), same units as
# GRID positions. The feed does not name the site of a plant: it is the site nearest the planter.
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

STEP_SECONDS = 2.0  # game states are read off the feed every 2 s, holding the last known positions
N_STEPS = int(ROUND_SECONDS / STEP_SECONDS)  # step t is the state at t * STEP_SECONDS after freeze time
