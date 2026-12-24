"""Which end of AERONET's sizes moves the rings of dust (amendment 9). Looked at after the result of 7.1; decides nothing.

usage: ends.py <aeronet folder> <table.npz>
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
import spheroids
import truth

RINGS = ((3.2, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 180))
WAYS = ("neither", "lower", "upper", "both")
DUST = ("Banizoumbou", "Dakar", "Solar_Village")
whole = truth.sizes


def ends(way):
    """The day's sizes with only this end counted in full, the other by half as before."""
    r = truth.TRIANGLES
    low, high = np.abs(r / 0.05 - 1) < 1e-9, np.abs(r / 15 - 1) < 1e-9

    def sizes(row):
        v = whole(row).copy()
        if way in ("neither", "upper"):
            v[r < 0.05 * (1 - 1e-9)] = 0
            v[low] /= 2
        if way in ("neither", "lower"):
            v[r > 15 * (1 + 1e-9)] = 0
            v[high] /= 2
        return v

    return sizes


def site(job):
    folder, path, name, nm = job
    table, rows = truth.Spheroids(path), aeronet.full(folder, name)
    angles, own = truth.phase(folder, name)
    out, share = [], []
    for t in aeronet.candidates(folder, name):
        r = rows[t]
        if t not in own or not np.isfinite(own[t][440]).all() or not np.isfinite(r["Refractive_Index-Real_Part[440nm]"]):
            continue
        day = []
        for way in WAYS:
            truth.sizes = ends(way)
            ext, _, p = truth.particles(r, table, nm)
            e = np.interp(angles, spheroids.ANGLES, np.log(p[0])) - np.log(own[t][nm])
            day.append([ext, *(np.mean(e[(angles >= lo) & (angles <= hi)]) for lo, hi in RINGS)])
        v = np.array([r[f"{x:.6f}"] for x in truth.RADII])
        out.append(day)
        share.append((v[0] / v.sum(), v[-1] / v.sum()))
        if len(out) == 40:  # the days of describe.py
            break
    return name, nm, np.array(out), np.array(share)


if __name__ == "__main__":
    print("ours against AERONET's, median of 40 days, %; rings", *(f"{lo:g}-{hi:g}" for lo, hi in RINGS))
    with ProcessPoolExecutor(6) as pool:
        for name, nm, q, v in pool.map(site, [(*sys.argv[1:3], s, nm) for s in DUST for nm in (440, 675)]):
            print(f"{name} {nm} nm; the first and the last size have {100 * np.median(v[:, 0]):.2f} and {100 * np.median(v[:, 1]):.2f} % of the volume")
            for i, way in enumerate(WAYS):
                print(f"    in full: {way:8}", *(f"{100 * np.median(q[:, i, 1 + j]):+6.2f}" for j in range(len(RINGS))), f"  extinction {100 * np.median(q[:, i, 0] / q[:, 0, 0] - 1):+.2f} %")
