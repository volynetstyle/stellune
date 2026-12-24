"""What F of section 7.2 forbids: the least share of errors above 5 % that any function of the three depths must make on these days.

usage: least.py <folder of floor.py>
Of a pair one day at least is off by delta or more, so at least half the share of delta above 5 % is above 5 % for the days; and 95 %
of the days cannot be nearer than the 90th percentile of delta. Intervals of 90 %: pairs drawn anew, and stations drawn anew (a pair
counts as often as both of its stations are drawn). "Shape" is the same after taking from every pair, band by band, the mean over the
ring's own sky beyond 30 degrees: what a wrong scale of an instrument would do is gone then. It decides nothing.
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import train

got = [q for f in sorted(Path(sys.argv[1]).rglob("*.json")) for q in json.loads(f.read_text())]
sites = sorted({q[k][0] for q in got for k in ("first", "second")})
at = np.array([[sites.index(q[k][0]) for k in ("first", "second")] for q in got])
rng = np.random.default_rng(20261224)
by_pair = np.array([np.bincount(rng.integers(0, len(got), len(got)), minlength=len(got)) for _ in range(2000)])
drawn = np.array([np.bincount(rng.integers(0, len(sites), len(sites)), minlength=len(sites)) for _ in range(2000)])
by_site = drawn[:, at[:, 0]] * drawn[:, at[:, 1]]
print(len(got), "pairs,", len(sites), "stations; pairs a station:", {s: int((at == i).any(1).sum()) for i, s in enumerate(sites)})


def interval(over, size, weights):
    v = (weights @ over) / np.maximum(weights @ size, 1)
    return 50 * np.percentile(v, [5, 95])  # half of the share, in per cent


for n in range(4):
    print(f"\nSun {got[0]['skies'][n]['sun']}: least share of errors above 5 %, [pairs], [stations]; least 95th percentile; the same for the shape alone")
    for lo, hi in train.RINGS:
        light, shape = [], []
        for q in got:
            s = q["skies"][n]
            g, d = np.array(s["angle"]), np.array(s["light"])[:13]
            m = (g >= lo) & (g < hi)
            if m.any():
                light.append(np.abs(d[:, m]).ravel())
                shape.append(np.abs(d[:, m] - d[:, g >= 30].mean(1, keepdims=True)).ravel())
        if len(light) < len(got):
            continue
        over, size = np.array([(v > 0.05).sum() for v in light]), np.array([v.size for v in light])
        a, b = interval(over, size, by_pair), interval(over, size, by_site)
        whole, form = np.concatenate(light), np.concatenate(shape)
        print(f"  {lo:5g}-{min(hi, 180):<4g} {50 * np.mean(whole > 0.05):4.1f} %  [{a[0]:.0f} {a[1]:.0f}]  [{b[0]:.0f} {b[1]:.0f}]   {100 * np.percentile(whole, 90):5.1f} %   shape: {50 * np.mean(form > 0.05):4.1f} %, {100 * np.percentile(form, 90):5.1f} %, median {100 * np.median(form):.1f} %")
