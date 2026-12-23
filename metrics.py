import numpy as np

from features import MOST, NOWHERE, SITE_XY

CLOCK = [0, 10, 20, 30, 40, 50]
BEFORE = [(20, 22), (10, 12), (4, 6), (0, 2)]


def score(prob, label):
    p = np.clip(prob[np.arange(len(label)), label], 1e-6, None)
    return float((prob.argmax(1) == label).mean()), float(-np.log(p).mean())


def calibration_error(prob, label, bins=10):
    sure, right = prob.max(1), prob.argmax(1) == label
    group = np.minimum((sure * bins).astype(int), bins - 1)
    return float(sum(abs(sure[group == g].sum() - right[group == g].sum()) for g in np.unique(group)) / len(label))


def evaluate(prob, time, target, until, maps, mid, opens, quiet, turning):
    three = np.array([len(SITE_XY[name]) == 3 for name in sorted(SITE_XY)])[maps]
    shows = target != NOWHERE
    sites = prob[:, :NOWHERE] / np.clip(prob[:, :NOWHERE].sum(1, keepdims=True), 1e-9, None)
    groups = {f"{clock} s into the round": time == clock for clock in CLOCK}
    groups |= {f"{lo}-{hi} s before they show up": shows & (until > lo) & (until <= hi) for lo, hi in BEFORE}
    groups |= {"mid-round, as it starts": opens, "mid-round, quiet moments": quiet, "mid-round, all states": mid,
               "mid-round, not there yet": mid & (until > 0), "mid-round, 10+ s before they show up": mid & (until >= 10),
               "mid-round, set on another site": mid & turning,
               "mid-round, two-site maps": mid & ~three, "mid-round, three-site maps": mid & three,
               "all states": np.ones(len(target), bool)}
    rows = {}
    for name, on in groups.items():
        some = on & shows
        rows[name] = (int(on.sum()), *score(sites[some], target[some]), *score(prob[on], target[on]),
                      calibration_error(sites[some], target[some]))
    return rows


def show(tables):
    names = list(tables)
    for title, i in (("which site, accuracy % / log loss", 1), ("with nowhere, accuracy % / log loss", 3)):
        print(f"{title:38s}" + "".join(f"{n:>20s}" for n in names))
        for bucket in tables[names[0]]:
            print(f"{bucket:38s}" + "".join(f"{100 * tables[n][bucket][i]:>12.1f} / {tables[n][bucket][i + 1]:.3f}" for n in names))
    print(f"{'mid-round odds off by, points':38s}"
          + "".join(f"{100 * tables[n]['mid-round, all states'][5]:>20.1f}" for n in names))


def evaluate_counts(odds, counts, real):
    expected = np.where(real, odds @ np.arange(MOST + 1), -1)
    truth = np.where(real, counts, -1)
    top = truth == truth.max(1, keepdims=True)
    clear = (truth.max(1) > 0) & (top.sum(1) == 1)
    right, loss = score(odds[real], counts[real])
    return {"moments": int(real.any(1).sum()), "attackers on a site right": right, "log loss": loss,
            "site with most attackers right": float(top[np.arange(len(top)), expected.argmax(1)][clear].mean()),
            "attackers per site off by": float(np.abs(expected[real] - counts[real]).mean())}


def show_counts(tables):
    names = list(tables)
    print(f"{'':38s}" + "".join(f"{n:>20s}" for n in names))
    for row in tables[names[0]]:
        print(f"{row:38s}" + "".join(f"{tables[n][row]:>20.3f}" for n in names))
