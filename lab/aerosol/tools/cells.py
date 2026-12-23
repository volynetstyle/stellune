"""The ceiling of the principal plane by cells, with the depth of the plane's own time, and how it depends on leaving out broken scans.

usage: cells.py <folder of ceiling.py's files> <folder of plane.py's files>
A scan is broken if at 10 to 30 degrees from the Sun it is off the almucantar of its hour by more than the threshold.
"""

import collections
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
import nature

known = {}
for f in Path(sys.argv[1]).rglob("*.json"):
    for q in json.loads(f.read_text()):
        if q["scan"] == "plane":
            known[q["site"], q["time"], q["band"], q["ring"]] = q
error, off = {}, {}
for f in Path(sys.argv[2]).rglob("*.json"):
    for x in json.loads(f.read_text()):
        key = x["site"], x["time"], x["band"]
        g, e = np.abs(x["plane"]["angle"]), np.array(x["plane"]["error"])
        a, h = np.array(x["almucantar"]["angle"]), np.array(x["almucantar"]["error"])
        for r, (lo, hi) in enumerate(nature.RINGS):
            if ((g >= lo) & (g < hi)).any():
                error[*key, r] = e[(g >= lo) & (g < hi)].mean()
        near, same = (g >= 10) & (g < 30), (a >= 10) & (a < 30)
        off[key] = e[near].mean() - h[same].mean() if near.any() and same.any() else np.inf


def cells(cut):
    for air in aeronet.TRAINING:
        for band in aeronet.BANDS:
            line = []
            for r in range(len(nature.RINGS)):
                c = [(k, q) for k, q in known.items() if aeronet.AIR[k[0]] == air and k[2:] == (band, r) and q["thick"] >= 0.2 and q["seen"] and k in error and abs(off[k[:3]]) <= cut]
                line.append(nature.verdict([error[k] for k, _ in c], [q["u"] for _, q in c], [k[0] for k, _ in c]))
            yield air, band, line


for cut in (np.inf, 0.2):
    print("all scans" if cut == np.inf else f"without scans off by more than {100 * cut:.0f} %", ": median, share of days within 2u, verdict")
    for air, band, line in cells(cut):
        print(f"  {air:8}{band}" + "".join((f"{100 * v['median']:+.1f} {100 * v['spread']:3.0f}% {v['verdict'][:4]}" if v["days"] else "-").rjust(17) for v in line))
print("threshold, %; scans left; verdicts")
for cut in (0.10, 0.15, 0.20, 0.25, 0.30, 0.40, 1, np.inf):
    n = collections.Counter(v["verdict"] for *_, line in cells(cut) for v in line)
    print(f"{100 * cut:5.0f}  {sum(abs(v) <= cut for v in off.values()):4}/{len(off)}  {dict(n)}")
