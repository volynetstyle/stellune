"""7.1, spheroids: optics from AERONET's sizes, index and share of spheres against AERONET's own, on training sites.

usage: describe.py <aeronet folder> [spheroids.npz]      without the table only days of 98 % spheres and more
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
folder, path = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None


def site(name):
    table = truth.Spheroids(path) if path else lambda um, index, r, v: (0.0, 0.0, np.zeros((6, spheroids.ANGLES.size)))
    rows = aeronet.full(folder, name)
    angles, own = truth.phase(folder, name)
    out = []
    for t in aeronet.candidates(folder, name):
        r = rows[t]
        if t not in own or not np.isfinite(own[t][440]).all() or (not path and not r["Sphericity_Factor(%)"] >= 98) or not np.isfinite(r["Refractive_Index-Real_Part[440nm]"]):
            continue
        for b in (440, 675):
            ext, sca, p = truth.particles(r, table, b)
            mine = np.exp(np.interp(angles, spheroids.ANGLES, np.log(p[0])))
            e = np.log(mine / own[t][b])
            out.append([b, r["Sphericity_Factor(%)"], np.log(ext / r[f"AOD_Extinction-Total[{b}nm]"]), sca / ext - r[f"Single_Scattering_Albedo[{b}nm]"], *(np.mean(e[(angles >= lo) & (angles <= hi)]) for lo, hi in RINGS)])
        if len(out) == 80:
            break
    return name, np.array(out)


if __name__ == "__main__":
    print("median and 95th percentile of the error, %; albedo in hundredths")
    print(f"{'':20}{'days':>5}{'spheres':>8}  {'extinction':>12} {'albedo':>12}", *(f"{a:g}-{b:g}".rjust(12) for a, b in RINGS))
    worst, judged = 0, 0
    with ProcessPoolExecutor(3) as pool:
        for name, q in pool.map(site, aeronet.AIR):
            for b in (440, 675):
                if not len(q):
                    print(f"{name:16}{b:4}    0")
                    continue
                m = q[q[:, 0] == b]
                judged += len(m)
                e = 100 * m[:, 2:]
                worst = np.maximum(worst, np.abs(np.median(e[:, 2:], 0)).max())  # an empty value stays
                print(f"{name:16}{b:4}{len(m):5}{np.median(m[:, 1]):8.0f}  ", *(f"{np.median(e[:, i]):+5.1f}{np.percentile(np.abs(e[:, i]), 95):6.1f} " for i in range(e.shape[1])), flush=True)
    print(f"largest median {worst:.1f} %, gate 5 %:", "ok" if judged and worst < 5 else "FAILS (or an empty value)")
