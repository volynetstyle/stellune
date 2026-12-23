"""Anomalous scans: a trained rule of quality control (amendment 5). It compares measurements with measurements, and uses no computed
sky, no retrieved particle and no form.

usage: anomaly.py <folder of plane.py's files> <aeronet folder>      trains the two numbers and leaves each station out in turn

The principal plane and the almucantar of one hour look at the same angles from the Sun through different depths of air. What light
scattered once would make of that is taken off; what is left at 10 to 30 degrees should be nothing.
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
import outside

PARTICLES, GAS = 0.59, 0.96  # what share of the depth dims the light: the particles throw most of it forward, where it is not lost
CUT = 0.20
NEAR = (10, 30)


def once(depth, sun, view):
    """ln of the light scattered once in a layer, but for the phase function and the depth; zenith angles in degrees."""
    a, b = 1 / np.cos(np.radians(sun)), 1 / np.cos(np.radians(view))
    d = np.where(abs(b - a) < 1e-6, 1e-6, b - a)
    return np.log(b * np.exp(-depth * a) * -np.expm1(-depth * d) / (depth * d))


def scans(folder, aero):
    """Each pair of scans in a band: ln(plane / almucantar) at the plane's points of 10 to 30 degrees above the Sun."""
    high, out = {}, []
    for f in sorted(Path(folder).rglob("*.json")):
        for x in json.loads(f.read_text()):
            site = x["site"]
            if site not in high:
                high[site] = next(float(g[0][10]) for _, g in map(aeronet.rows, sorted((Path(aero) / site).glob("*-plane.txt"))) if g)
            angle, i = np.unique(x["almucantar"]["angle"], return_index=True)
            t = np.array(x["plane"]["angle"])
            m = (t >= NEAR[0]) & (t <= NEAR[1]) & (t <= angle[-1])
            ratio = np.array(x["plane"]["light"])[m] - np.interp(np.log(t[m]), np.log(angle), np.array(x["almucantar"]["light"])[i])
            out.append(dict(key=(site, x["time"], x["band"]), t=t[m], ratio=ratio, sun=x["sza"], depth=x["depth"], air=float(outside.air(x["band"], high[site]))))
    return out


def off(s, particles=PARTICLES, gas=GAS):
    """How far the two scans are apart: the median over the points, ln. Fewer than three points: not known."""
    if s["t"].size < 3:
        return np.nan
    (z0, z1), (u0, u1) = s["sun"], s["depth"]
    air = s["air"]
    way = once(particles * u1 + gas * air, z1, z1 - s["t"]) - once(particles * u0 + gas * air, z0, z0) + np.log((u1 + air) / (u0 + air))
    return float(np.median(s["ratio"] - way))


def train(some):
    from scipy.optimize import minimize

    def loss(v):  # Huber's, at 5 %: a scan that is far off pulls no harder than one at that limit
        r = np.abs([off(s, *np.maximum(v, 1e-4)) for s in some])
        return np.mean(np.where(r < 0.05, r * r / 0.1, r - 0.025)) + 1e3 * np.sum(np.minimum(v, 0) ** 2)

    return minimize(loss, [0.5, 0.5], method="Nelder-Mead", options=dict(xatol=2e-3, fatol=1e-6)).x


if __name__ == "__main__":
    every = [s for s in scans(*sys.argv[1:3]) if s["t"].size >= 3]
    print(len(every), "pairs; trained on all:", train(every).round(3), "used:", PARTICLES, GAS)
    left = []
    for site in aeronet.AIR:
        v = train([s for s in every if s["key"][0] != site])
        r = 100 * np.array([off(s, *v) for s in every if s["key"][0] == site])
        left.extend(r)
        print(f"  without {site:18}{v[0]:.3f} {v[1]:.3f}; its own scans: median {np.median(r):+5.1f} %, 5th and 95th percentile {np.percentile(r, 5):+5.0f} {np.percentile(r, 95):+5.0f}, beyond 20 %: {np.sum(abs(r) > 20)} of {r.size}")
    left = np.abs(left)
    print("beyond 15, 20, 25, 40 %, each station by the numbers of the others:", [int(np.sum(left > c)) for c in (15, 20, 25, 40)])
