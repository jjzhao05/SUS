import numpy as np

from baselines import OUT
from dataset import N_SITES, SPLITS, load, mid_round
from features import CLASSES, MOST, NO_PLANT, ROOT

PREDICTIONS = ROOT / "data" / "predictions"


def columns(prob):
    if prob.ndim == 3:
        return {"defenders": prob[..., :MOST + 1], "p_stack": prob[..., MOST + 1], "p_rotate": prob[..., MOST + 2]}
    if prob.shape[1] == N_SITES:
        return {"p_rotate": prob}
    sites, per_site = prob[:, :NO_PLANT], prob[:, NO_PLANT + 1:]
    out = {"probs": sites / np.maximum(sites.sum(1, keepdims=True), 1e-9), "p_plant": 1 - prob[:, NO_PLANT]}
    if per_site.shape[1]:
        per_site = per_site.reshape(len(prob), N_SITES, MOST + 2)
        out |= {"attackers_in_10s": per_site[..., :MOST + 1], "p_rotate": per_site[..., MOST + 1]}
    return out


def main():
    d = load()
    rows = np.repeat(np.arange(len(d["round_n"])), d["round_n"])
    site = np.array(CLASSES[:NO_PLANT] + [""])[d["round_label"]]
    mid = mid_round(d)[0]
    PREDICTIONS.mkdir(parents=True, exist_ok=True)
    for path in sorted(OUT.glob("*_probs.npy")):
        prob = np.load(path)
        if len(prob) != len(rows):
            print(f"skipped {path.name}: made from an older data/states.npz, train that model again")
            continue
        name = path.stem.removesuffix("_probs")
        found = {k: v.astype(np.float32) for k, v in columns(prob).items()}
        np.savez_compressed(
            PREDICTIONS / f"{name}.npz", series_id=d["round_series"][rows], game_id=d["round_game"][rows],
            round_num=d["round_number"][rows], t=d["time"].astype(np.float32), **found, site=site[rows], mid_round=mid,
            split=np.array(list(SPLITS))[d["round_split"]][rows])
        print(f"{name}: {len(prob)} states, {', '.join(found)}", flush=True)


if __name__ == "__main__":
    main()
