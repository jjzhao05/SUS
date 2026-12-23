"""Test each new input on its own: same data and split, several seeds each.

    first     the first version's inputs
    +utility  first + ability casts          +sites  first + shared site scoring
    +players  first + player tendencies      +buys   first + buy types
    +paths    first + each attacker's destination as a second target
    +lulls    first + time and place of the last fight
    +focus    first + mid-round states weighed more in training
    all       everything

The seeds show how much a score moves by chance; a change only counts if it moves the mean
by more than that. Finished runs are kept in data/models/experiments, so an interrupted
batch picks up where it stopped. Compare variants on val, and look at --test once at the end.

Usage:
    python experiments.py                                 # both models, full view, 3 seeds
    python experiments.py --model gbm --view defenders
    python experiments.py --show --test                   # only print finished runs
"""

import argparse
import json
import subprocess
import sys

import numpy as np

from baselines import OUT, gbm, scores
from dataset import load
from features import PARTS, ROOT

RUNS = OUT / "experiments"
VARIANTS = {"first": [], **{f"+{part}": [part] for part in PARTS}, "all": PARTS}
BUCKETS = ["mid-round, as it starts", "mid-round, quiet moments", "mid-round, all states", "mid-round, 10+ s before the plant",
           "mid-round, two-site maps", "mid-round, three-site maps", "all states"]


def run(model, view, variant, seed, extra):
    name = f"{model}_{view}_{variant.lstrip('+')}_{seed}"
    if (RUNS / f"{name}.json").exists():
        return
    print(f"\n=== {name}", flush=True)
    if model == "gbm":
        d = load()
        rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
        _, prob = gbm(d, view, VARIANTS[variant], seed)
        (RUNS / f"{name}.json").write_text(json.dumps({s: scores(d, prob, rows, s) for s in ("val", "test")}))
        return
    without = [part for part in PARTS if part not in VARIANTS[variant]]
    command = [sys.executable, "transformer.py", "--view", view, "--seed", str(seed), "--name", f"experiments/{name}"]
    subprocess.run(command + (["--without", *without] if without else []) + extra, cwd=ROOT, check=True)


def table(model, view, split):
    """Site accuracy and log loss, mean and spread over the seeds."""
    print(f"\n{model}, {view}, {split}: site accuracy % (+- sd over seeds) / log loss (+- sd)")
    print(f"{'':36s}" + "".join(f"{v:>28s}" for v in VARIANTS))
    for bucket in BUCKETS:
        cells = []
        for variant in VARIANTS:
            files = sorted(RUNS.glob(f"{model}_{view}_{variant.lstrip('+')}_[0-9]*.json"))
            runs = np.array([json.loads(f.read_text())[split][bucket][1:3] for f in files])
            if len(runs) == 0:
                cells.append("-")
                continue
            (acc, loss), (acc_sd, loss_sd) = runs.mean(0), runs.std(0, ddof=1) if len(runs) > 1 else (0, 0)
            cells.append(f"{100 * acc:.1f} +-{100 * acc_sd:.1f} / {loss:.3f} +-{loss_sd:.3f}")
        print(f"{bucket:36s}" + "".join(f"{c:>28s}" for c in cells))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", choices=["gbm", "transformer"], nargs="+", default=["gbm", "transformer"])
    parser.add_argument("--view", choices=["full", "defenders"], nargs="+", default=["full"])
    parser.add_argument("--seeds", type=int, default=3)
    parser.add_argument("--show", action="store_true", help="train nothing, print what is finished")
    parser.add_argument("--test", action="store_true", help="also print the test set")
    args, extra = parser.parse_known_args()  # anything else goes to transformer.py, e.g. --epochs 15
    RUNS.mkdir(parents=True, exist_ok=True)

    for model in args.model:
        for view in args.view:
            for variant in [] if args.show else VARIANTS:
                if model == "gbm" and variant in ("+sites", "+paths"):
                    continue  # these two only exist in the transformer
                for seed in range(args.seeds):
                    run(model, view, variant, seed, extra)
            for split in ("val", "test") if args.test else ("val",):
                table(model, view, split)


if __name__ == "__main__":
    main()
