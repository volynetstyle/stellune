"""The program's table of bent light, read as its shader reads it, against sunlight.py of lab/twilight: all heights, angles and bands.

The measure is fixed before the run: at most 0.005 of the light above the air, anywhere.
usage: compare.py <air.json> <table.json>
"""
import json
import sys
from pathlib import Path

import numpy as np

import check
import sunlight

air, t = (json.loads(Path(p).read_text()) for p in sys.argv[1:3])
R, A, H = t["radiusKm"], t["angles"], t["heights"]
depth = np.array(t["depth"]).reshape(4, H, A, 4)
worst = 0
seen = 0
# The haze begins and ends between two samples of the profile: the reference gets edges there too.
plain = check.heights
samples = lambda top: top * (np.concatenate([np.floor(np.sqrt(np.array([2, 12]) / top) * 1023) + k for k in (0, 1)]) / 1023) ** 2
check.heights = lambda top: np.unique(np.r_[plain(top), samples(top)])
spots = []
rows = []
for b in range(16):
    edge, sca, absorption, _, bend, _ = check.program(air, b)
    truth = sunlight.lights(edge, sca.sum(0) + absorption, bend)[1]
    z = edge / 1000 - edge[0] / 1000
    rho = np.sqrt(z * (2 * R + z))
    above = np.pi / 2 + np.arctan2(rho, R)[:, None] + t["dip"] - np.radians(sunlight.ANGLES)
    tangent = np.tan(np.maximum(above, 0) / 2)
    x = (1 + t["crowd"] / t["span"]) * tangent / (tangent + t["crowd"]) * (A - 1)
    assert x.max() <= A - 1, x.max()
    y = np.broadcast_to((rho / rho[-1])[:, None] * (H - 1), x.shape)
    i, j = np.minimum(x.astype(int), A - 2), np.minimum(y.astype(int), H - 2)
    f, g = x - i, y - j
    d = depth[b // 4, :, :, b % 4]
    ours = np.exp(-((d[j, i] * (1 - f) + d[j, i + 1] * f) * (1 - g) + (d[j + 1, i] * (1 - f) + d[j + 1, i + 1] * f) * g)) * (above > 0)
    off = ours - truth
    k = np.unravel_index(np.abs(off).argmax(), off.shape)
    ratio = np.where(truth > 0.01, ours / np.maximum(truth, 0.01) - 1, 0)
    m = np.unravel_index(np.abs(ratio).argmax(), off.shape)
    low = (truth > 0.01) & (np.radians(sunlight.ANGLES) > np.pi / 2)
    rows.append((air["nm"][b], off[k], z[k[0]], sunlight.ANGLES[k[1]], truth[k], 100 * ratio[m], z[m[0]], sunlight.ANGLES[m[1]], truth[m], 100 * np.sqrt((ratio[low] ** 2).mean()), 100 * ratio[low].mean()))
    worst = max(worst, abs(off[k]))
    seen += off.size
    spots += [(z[a], sunlight.ANGLES[c], off[a, c]) for a, c in zip(*np.nonzero(np.abs(off) > 0.005))]
print("  nm | largest difference, at km, degrees, of | largest ratio where more than 0.01 is left, %, at km, degrees, of | below the horizontal: rms, mean, %")
for q in rows:
    print("%6.1f | %+8.5f %7.2f %7.2f %7.4f | %+6.2f %7.2f %7.2f %7.4f | %5.2f %+5.2f" % q)
print(f"largest {worst:.5f}, gate 0.005:", "ok" if worst <= 0.005 else "FAILS")
print(f"beyond 0.005: {len(spots)} of {seen}", "; heights, km, and angles of them: " + ", ".join(f"{a:.2f} at {min(s[1] for s in spots if s[0] == a):.2f}-{max(s[1] for s in spots if s[0] == a):.2f}" for a in sorted({s[0] for s in spots})) if spots else "")

# The program finds the light of what is seen from the ground (Sun, Moon, stars) along a straight line in the direction where it is seen. What
# the bent ray that comes from there keeps, over what the straight one keeps, less one, %.
up = np.array([0, 0.25, 0.5, 1, 2, 3, 5, 10, 20])
print("\nlight along the bent ray over that along the straight one from the ground at the same apparent height, less one, %")
print("    nm " + "".join("%8.2f°" % h for h in up))
for b in range(0, 16, 2):
    edge, sca, absorption, _, bend, _ = check.program(air, b)
    slant = np.radians(90 - up)
    bent, straight = (sunlight.rays(edge, q, sca.sum(0) + absorption, 0, slant)[1] for q in (edge * (1 + bend), edge))
    print("%6.1f " % air["nm"][b] + "".join("%+9.2f" % v for v in 100 * (np.exp(straight - bent) - 1)) + "   straight depth at 0° %.2f" % straight[0])
