import numpy as np

from features import NO_PLANT, SITE_XY

CLOCK = [0, 10, 20, 30, 40, 50]
BEFORE = [(20, 22), (10, 12), (4, 6), (0, 2)]


def score(prob, label):
    p = np.clip(prob[np.arange(len(label)), label], 1e-6, None)
    return float((prob.argmax(1) == label).mean()), float(-np.log(p).mean())


def calibration_error(prob, label, bins=10):
    sure, right = prob.max(1), prob.argmax(1) == label
    group = np.minimum((sure * bins).astype(int), bins - 1)
    return float(sum(abs(sure[group == g].sum() - right[group == g].sum()) for g in np.unique(group)) / len(label))


def evaluate(prob, time, label, plant_time, maps, mid, opens, quiet):
    three = np.array([len(SITE_XY[name]) == 3 for name in sorted(SITE_XY)])[maps]
    planted = label != NO_PLANT
    sites = prob[:, :NO_PLANT] / np.clip(prob[:, :NO_PLANT].sum(1, keepdims=True), 1e-9, None)
    rows = {}
    for clock in CLOCK:
        on = time == clock
        rows[f"{clock} s into the round"] = (int(on.sum()), *score(sites[on & planted], label[on & planted]),
                                             *score(prob[on], label[on]),
                                             calibration_error(sites[on & planted], label[on & planted]))
    for lo, hi in BEFORE:
        on = planted & (plant_time - time > lo) & (plant_time - time <= hi)
        rows[f"{lo}-{hi} s before the plant"] = (int(on.sum()), *score(sites[on], label[on]), None, None,
                                                 calibration_error(sites[on], label[on]))
    left = np.where(planted, plant_time - time, np.inf)
    groups = {"mid-round, as it starts": opens, "mid-round, quiet moments": quiet, "mid-round, all states": mid,
              "mid-round, 10+ s before the plant": mid & planted & (left >= 10),
              "mid-round, two-site maps": mid & ~three, "mid-round, three-site maps": mid & three,
              "two-site maps": ~three, "three-site maps": three, "all states": np.ones(len(label), bool)}
    for name, on in groups.items():
        rows[name] = (int(on.sum()), *score(sites[on & planted], label[on & planted]), *score(prob[on], label[on]),
                      calibration_error(sites[on & planted], label[on & planted]))
    return rows


def show(tables):
    names = list(tables)
    buckets = list(tables[names[0]])
    for title, i in (("which site, accuracy % / log loss", 1), ("all four, accuracy % / log loss", 3)):
        print(f"{title:36s}" + "".join(f"{n:>20s}" for n in names))
        for bucket in buckets:
            cells = [tables[n][bucket] for n in names]
            if cells[0][i] is not None:
                print(f"{bucket:36s}" + "".join(f"{100 * c[i]:>12.1f} / {c[i + 1]:.3f}" for c in cells))
    print(f"{'mid-round odds off by, points':36s}"
          + "".join(f"{100 * tables[n]['mid-round, all states'][5]:>20.1f}" for n in names))
