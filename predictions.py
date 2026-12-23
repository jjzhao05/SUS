"""data/models/<model>_probs.npy -> data/predictions/<model>.npz, the file the replay app reads.

One row per game state (every 2 s from the end of freeze time to the plant or round end):
series_id, game_id, round_num, t, probs (A, B, C given a plant), p_plant, site, mid_round (first contact
until commitment, see features.COMMIT_DISTANCE) and split.
Models have seen the answers of the "train" rows, so show "test" rounds when judging one.

Usage:
    python predictions.py            # every trained model
"""

import numpy as np

from baselines import OUT
from dataset import SPLITS, load, mid_round
from features import CLASSES, NO_PLANT, ROOT

PREDICTIONS = ROOT / "data" / "predictions"


def main():
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    site = np.array(CLASSES[:NO_PLANT] + [""])[d["round_label"]]
    PREDICTIONS.mkdir(parents=True, exist_ok=True)
    for path in sorted(OUT.glob("*_probs.npy")):
        prob = np.load(path)
        if len(prob) != len(rows):
            print(f"skipped {path.name}: made from an older data/states.npz, train that model again")
            continue
        sites = prob[:, :NO_PLANT]
        name = path.stem.removesuffix("_probs")
        np.savez_compressed(
            PREDICTIONS / f"{name}.npz", series_id=d["round_series"][rows], game_id=d["round_game"][rows],
            round_num=d["round_number"][rows], t=d["time"].astype(np.float32),
            probs=(sites / np.maximum(sites.sum(1, keepdims=True), 1e-9)).astype(np.float32),
            p_plant=1 - prob[:, NO_PLANT], site=site[rows], mid_round=mid_round(d)[0],
            split=np.array(list(SPLITS))[d["round_split"]][rows])
        print(f"{name}: {len(prob)} states")


if __name__ == "__main__":
    main()
