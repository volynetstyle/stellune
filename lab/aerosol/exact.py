"""Our own table of spheroids: the exact solution (tmatrix.rs) for the sizes that make the light of the sky, and a tail of larger ones.

usage: exact.py run <tmatrix> <0 ... 55> <out folder>      one refractive index, all sizes and shapes
       exact.py table <folder> <out.npz>

The shapes and their shares are AERONET's published ones (spheroids.py), half flat, half long. Up to x = 40 nothing is approximated.
At the training sites the larger particles give 1 to 3 % of dust's light beyond 3 degrees and 10 to 20 % nearer to the Sun. There the
light is taken apart: what the shadow diffracts is computed for each size (Fraunhofer, over all turns), and what goes through and is
reflected keeps the angles it has at 27 ... 40, its sum falling with size as it does there.
"""

import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import spheroids

REAL = np.round(np.arange(1.32, 1.601, 0.04), 2)
IMAG = np.array([0.0, 0.001, 0.003, 0.008, 0.018, 0.04, 0.08])
STEP = 0.1
X = np.round(0.2 * np.exp(STEP * np.arange(54)), 6)  # to 40.07
LARGER = np.round(0.2 * np.exp(STEP * np.arange(54, 72)), 6)  # to 242


def run(program, number, folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    n, k = REAL[number // IMAG.size], IMAG[number % IMAG.size]
    shapes, angles = folder / "shapes.txt", folder / "angles.txt"
    shapes.write_text("".join(f"{e!r} {s!r}\n{1 / e!r} {s!r}\n" for e, s in zip(spheroids.RATIO.tolist(), spheroids.SHARE.tolist())))
    angles.write_text("\n".join(map(repr, spheroids.ANGLES.tolist())))
    out = folder / f"{n:.2f}_{k:.3f}.txt"
    subprocess.run([program, str(n), str(k), shapes, ",".join(map(str, X)), angles, out, "8", str(os.cpu_count())], check=True)


def shadow(x):
    """Of spheroids of equal volume in all turns: mean shadow and what it diffracts (mean over the sphere = the shadow), in the
    units of the table."""
    nodes, weights = np.polynomial.legendre.leggauss(32)
    turn, wt = (nodes + 1) / 2, weights / 2  # cos of the axis to the light
    psi, wp = (nodes + 1) * np.pi / 4, weights / 2
    angle = np.radians(spheroids.ANGLES)
    from scipy.special import j1

    area, light = 0.0, 0.0
    for e, share in zip(spheroids.RATIO, spheroids.SHARE / spheroids.SHARE.sum()):
        for ratio in (e, 1 / e):
            across = x * ratio ** (-1 / 3)
            other = np.sqrt((ratio * across) ** 2 * (1 - turn**2) + (across * turn) ** 2)
            g = np.pi * across * other
            reach = np.sqrt((across * np.cos(psi)) ** 2 + (other[:, None] * np.sin(psi)) ** 2)
            u = np.maximum(reach[..., None] * np.sin(angle), 1e-9)
            one = (2 * j1(u) / u * (1 + np.cos(angle)) / 2) ** 2
            light = light + share / 2 * np.einsum("t,p,tpa->a", wt * g**2 / np.pi, wp, one)
            area += share / 2 * wt @ g
    volume = 4 / 3 * np.pi * x**3
    return area / volume, light / volume


def tail(ext, sca, m):
    """The larger sizes of one index, from what is exact below."""
    last, long = np.arange(X.size - 4, X.size), np.arange(X.size - 8, X.size)
    below = [shadow(X[i]) for i in long]
    a = np.array([s[0] for s in below])
    rest = (sca[long] - a) / a  # through and reflected, a share of the shadow
    slope = min(np.polyfit(X[long], np.log(rest), 1)[0], 0.0)
    level = np.exp(np.mean(np.log(rest) - slope * X[long]))
    edge = np.mean((ext[last] - 2 * a[-4:]) / a[-4:] * X[last] ** (2 / 3))
    form = np.zeros(m.shape[1:])
    for i, (area, light) in zip(last, below[-4:]):
        q = m[i].copy()
        q[[0, 2, 3, 5]] -= light
        form += q / (sca[i] - area) / last.size
    out = []
    for x in LARGER:
        area, light = shadow(x)
        # the share that is left cannot fall below what the surface alone reflects, a tenth of the shadow at most
        share = max(level * np.exp(slope * x), min(0.05, rest[-1]))
        q = form * share * area
        q[[0, 2, 3, 5]] += light
        out.append((area * (2 + edge * x ** (-2 / 3)), area * (1 + share), q))
    return [np.array(v) for v in zip(*out)]


def table(folder, path):
    size = X.size + LARGER.size
    shape = (REAL.size, IMAG.size, size)
    ext, sca, matrix = np.zeros(shape), np.zeros(shape), np.zeros((*shape, 6, spheroids.ANGLES.size), np.float32)
    worst = 0
    for i, n in enumerate(REAL):
        for j, k in enumerate(IMAG):
            q = np.loadtxt(Path(folder) / f"{n:.2f}_{k:.3f}.txt")
            assert np.allclose(q[:, 0], X), (n, k)
            e, s, m = q[:, 1], q[:, 2], q[:, 4:].reshape(X.size, 6, -1)
            if k == 0:
                worst = max(worst, q[:, 3].max())
                print(f"n {n:.2f}: energy lost, the worst shape and size {q[:, 3].max():.1e} at x = {X[q[:, 3].argmax()]:.1f}")
            assert np.isfinite(q).all() and (m[:, 0] > 0).all() and (s <= e * 1.001).all(), (n, k)
            more = tail(e, s, m)
            ext[i, j], sca[i, j], matrix[i, j] = (np.concatenate(v) for v in zip((e, s, m), more))
    print(f"energy is kept within {worst:.1e}, gate 1e-3:", "ok" if worst < 1e-3 else "FAILS")
    np.savez(path, real=REAL, imag=IMAG, x=np.concatenate([X, LARGER]), angles=spheroids.ANGLES, ext=ext, sca=sca, matrix=matrix, cubic=True)


if __name__ == "__main__":
    if sys.argv[1] == "run":
        run(sys.argv[2], int(sys.argv[3]), sys.argv[4])
    else:
        table(*sys.argv[2:])
