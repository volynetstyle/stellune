"""AERONET's two scans of the same hour against each other: error of the plane less that of the almucantar, day by day.

usage: scans.py <folder of ceiling.py's files>
The description of the air is the same in both, so what is left is the two measurements (and the 6 degrees the Sun has moved).
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
import nature

got = {}
for f in Path(sys.argv[1]).rglob("*.json"):
    for q in json.loads(f.read_text()):
        got[q["scan"], q["site"], q["time"], q["band"], q["ring"]] = q["e"], q["thick"], q["seen"]
print("median of the difference, %, and the middle half of the days")
print(" " * 24 + "".join(f"{lo:g}-{min(hi, 180):g}".rjust(20) for lo, hi in nature.RINGS))
for band in aeronet.BANDS:
    for site in (None, *aeronet.AIR):
        line = ""
        for ring in range(len(nature.RINGS)):
            d = [e - got["almucantar", *k[1:]][0] for k, (e, thick, seen) in got.items() if k[0] == "plane" and k[3:] == (band, ring) and site in (None, k[1]) and thick >= 0.2 and seen and ("almucantar", *k[1:]) in got]
            line += (f"{100 * np.median(d):+.1f} ({100 * np.percentile(d, 25):+.0f} {100 * np.percentile(d, 75):+.0f}) {len(d)}" if len(d) > 4 else "-").rjust(20)
        print(f"{band} {site or 'all':20}{line}")
