"""Scores shared by baselines.py and transformer.py.

Every model gives P(A), P(B), P(C), P(no plant) for every state. Two questions are scored:

    which site   only rounds with a plant, probabilities rescaled to the sites alone
    all four     every round, "no plant" included

The clock buckets take one state per round; "all states" weighs long rounds more.
"""

import numpy as np

from features import NO_PLANT, SITE_XY

CLOCK = [0, 10, 20, 30, 40, 50]  # seconds since freeze time ended
BEFORE = [(20, 22), (10, 12), (4, 6), (0, 2)]  # seconds left until the plant


def score(prob, label):
    """Accuracy and log loss (nats) of [n, k] probabilities."""
    p = np.clip(prob[np.arange(len(label)), label], 1e-6, None)
    return float((prob.argmax(1) == label).mean()), float(-np.log(p).mean())


def evaluate(prob, time, label, plant_time, maps):
    """{bucket: (states, site accuracy, site log loss, four-way accuracy, four-way log loss)}.

    maps holds each state's index into sorted(SITE_XY). Maps with three sites are harder to
    call than maps with two, so they are also scored apart.
    """
    three = np.array([len(SITE_XY[name]) == 3 for name in sorted(SITE_XY)])[maps]
    planted = label != NO_PLANT
    sites = prob[:, :NO_PLANT] / np.clip(prob[:, :NO_PLANT].sum(1, keepdims=True), 1e-9, None)
    rows = {}
    for clock in CLOCK:
        on = time == clock
        rows[f"{clock} s into the round"] = (int(on.sum()), *score(sites[on & planted], label[on & planted]),
                                             *score(prob[on], label[on]))
    for lo, hi in BEFORE:
        on = planted & (plant_time - time > lo) & (plant_time - time <= hi)
        rows[f"{lo}-{hi} s before the plant"] = (int(on.sum()), *score(sites[on], label[on]), None, None)
    for name, on in (("two-site maps", ~three), ("three-site maps", three), ("all states", np.ones(len(label), bool))):
        rows[name] = (int(on.sum()), *score(sites[on & planted], label[on & planted]), *score(prob[on], label[on]))
    return rows


def show(tables):
    """Print the scores of several models side by side."""
    names = list(tables)
    buckets = list(tables[names[0]])
    for title, i in (("which site, accuracy % / log loss", 1), ("all four, accuracy % / log loss", 3)):
        print(f"{title:36s}" + "".join(f"{n:>20s}" for n in names))
        for bucket in buckets:
            cells = [tables[n][bucket] for n in names]
            if cells[0][i] is not None:
                print(f"{bucket:36s}" + "".join(f"{100 * c[i]:>12.1f} / {c[i + 1]:.3f}" for c in cells))
