"""The ceiling of the principal plane by cells, with the depth of the plane's own time, and how it depends on leaving out anomalous scans.

usage: cells.py <folder of ceiling.py's files> <folder of plane.py's files> <aeronet folder>
anomaly.py says which scans are anomalous, from measurements alone. Its threshold is 20 %; the others show what hangs on it.
"""

import collections
import json
import sys
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import aeronet
import anomaly
import nature

known = {}
for f in Path(sys.argv[1]).rglob("*.json"):
    for q in json.loads(f.read_text()):
        if q["scan"] == "plane":
            known[q["site"], q["time"], q["band"], q["ring"]] = q
off = {s["key"]: anomaly.off(s) for s in anomaly.scans(*sys.argv[2:4])}
error = {}
for f in Path(sys.argv[2]).rglob("*.json"):
    for x in json.loads(f.read_text()):
        key = x["site"], x["time"], x["band"]
        g, e = np.abs(x["plane"]["angle"]), np.array(x["plane"]["error"])
        for r, (lo, hi) in enumerate(nature.RINGS):
            if ((g >= lo) & (g < hi)).any():
                error[*key, r] = e[(g >= lo) & (g < hi)].mean()


def cells(cut):
    for air in aeronet.TRAINING:
        for band in aeronet.BANDS:
            line = []
            for r in range(len(nature.RINGS)):
                c = [(k, q) for k, q in known.items() if aeronet.AIR[k[0]] == air and k[2:] == (band, r) and q["thick"] >= 0.2 and q["seen"] and k in error and (cut == np.inf or abs(off[k[:3]]) <= cut)]
                line.append(nature.verdict([error[k] for k, _ in c], [q["u"] for _, q in c], [k[0] for k, _ in c]))
            yield air, band, line


for cut in (np.inf, anomaly.CUT):
    print("all scans" if cut == np.inf else f"without scans off by more than {100 * cut:.0f} %", ": median, share of days within 2u, verdict")
    for air, band, line in cells(cut):
        print(f"  {air:8}{band}" + "".join((f"{100 * v['median']:+.1f} {100 * v['spread']:3.0f}% {v['verdict'][:4]}" if v["days"] else "-").rjust(17) for v in line))
print("threshold, %; scans left; verdicts")
for cut in (0.15, 0.20, 0.25, 0.40, np.inf):
    n = collections.Counter(v["verdict"] for *_, line in cells(cut) for v in line)
    print(f"{100 * cut:5.0f}  {sum(cut == np.inf or abs(v) <= cut for v in off.values()):4}/{len(off)}  {dict(n)}")
