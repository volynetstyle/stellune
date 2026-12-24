"""K3, looked at AFTER the result of stage 2 (K3.md); decides nothing. The norm of the phase functions by another rule, asymmetries above one,
Mie's asymmetry against the published one, and what the ends of the sizes are worth.

usage: k3_after.py <folder of AERONET's files> <out of k3.py spheres>
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parents[1])]
import k3
from truth import BANDS, FINE, RADII

PARTS = "Total", "Fine", "Coarse"


def say(v):
    return f"{np.median(v):+.4f} ({np.quantile(v, 0.05):+.4f} to {np.quantile(v, 0.95):+.4f}), most {np.abs(v).max():.4f}"


def mie(job):
    """Asymmetry at 440 and 1020 nm of all sizes, of those up to 0.5 um and of those above, from angles fine enough for the forward peak."""
    import optics

    v, n, k = job
    t = np.unique(np.concatenate([[0], np.geomspace(2e-4, 0.2, 250), np.linspace(0.2, np.pi, 900)]))
    dv, out = np.interp(np.log(FINE), np.log(RADII), v), []
    for i in (0, 3):
        for part in (np.ones(FINE.size), FINE <= 0.5, FINE > 0.5):
            m = optics.ensemble(BANDS[i] / 1000, complex(n[i], -k[i]), FINE, dv * part, np.degrees(t))[2]
            out.append(np.trapezoid(m[0] * np.sin(t) * np.cos(t), t) / 2)
    return out


def main(folder, out):
    a, p = k3.load(folder, "inversion15"), k3.load(folder, "phase15")
    angle = np.array([float(x.split("[")[0]) for x in p if x.endswith("[440nm]") and x[0].isdigit()])
    up = np.argsort(angle)
    t = np.radians(angle[up])
    x, w = np.polynomial.legendre.leggauss(8)
    for b in BANDS:
        f = np.log(np.stack([p[f"{q:.6f}[{b}nm]"] for q in angle], 1)[:, up])
        mean = np.zeros(len(f))
        for j in range(t.size - 1):  # eight points in every gap, ln P straight in the angle
            half = (t[j + 1] - t[j]) / 2
            for u, v in zip((1 + x) / 2, w):
                mean += v * half * np.sin(t[j] + 2 * half * u) * np.exp(f[:, j] * (1 - u) + f[:, j + 1] * u) / 2
        print(f"{b} nm: mean over the sphere with ln P straight between the 83 angles, less 1: {say(mean - 1)}; within 1e-4 in {100 * (np.abs(mean - 1) <= 1e-4).mean():.2f} %")
    for part in PARTS:
        g = [a[f"Asymmetry_Factor-{part}[{b}nm]"] for b in BANDS]
        print(f"asymmetry, {part.lower()}: above 1, which cannot be, in", ", ".join(f"{100 * (v > 1).mean():.3f} %" for v in g), "of the retrievals; most", ", ".join(f"{np.nanmax(v):.2f}" for v in g))
    d = np.load(Path(out) / "spheres.npz")
    where = {"|".join(k): i for i, k in enumerate(a["key"])}
    at = [where[k] for k in d["who"]]
    v = np.stack([a[f"{r:.6f}"] for r in RADII], 1)[at]
    n, k = (np.stack([a[f"Refractive_Index-{q}_Part[{b}nm]"] for b in BANDS], 1)[at] for q in ("Real", "Imaginary"))
    with ProcessPoolExecutor(5) as pool:
        got = np.array(list(pool.map(mie, zip(v, n, k)))).reshape(-1, 2, 3)
    for i, b in enumerate((440, 1020)):
        for j, part in enumerate(PARTS):
            print(f"{b} nm, {len(at)} retrievals of spheres, {part.lower()}: published asymmetry less Mie's {say(a[f'Asymmetry_Factor-{part}[{b}nm]'][at] - got[:, i, j])}")
    g = d["got"]
    for i, b in enumerate(BANDS):
        print(f"{b} nm: triangles beyond the ends against cut ends: extinction {say(g[:, 1, i, 0] / g[:, 0, i, 0] - 1)}; ln P, 80 to 120: {say(g[:, 1, i, 7] - g[:, 0, i, 7])}; 120 to 180: {say(g[:, 1, i, 8] - g[:, 0, i, 8])}")
    print("steps of ln r between 440 nm and the other bands:", ", ".join(f"{b}: {np.log(b / 440) / k3.STEP:.2f}" for b in BANDS[1:]))


if __name__ == "__main__":
    main(*sys.argv[1:])
