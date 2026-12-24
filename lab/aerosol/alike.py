"""Two solvers' hands compared, particle by particle. usage: alike.py <folder a> <folder b>   (a: the solver in use, b: the experimental one)

Nothing of a mixture hides here: every particle was written by itself. Elements are compared as shares of P11 at the same angle."""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import hybrid

NAMES = "ext", "sca", "P11", "others/P11"


def load(folder):
    return {f.name: f for f in Path(folder).glob("**/hand*.npz")}


def compare(pair):
    a, b = (np.load(f) for f in pair)
    assert (a["particle"] == b["particle"]).all(), pair
    (u, v), (m, n) = (d["sums"] for d in (a, b)), (d["matrix"] for d in (a, b))
    off = np.abs(m - n) / m[:, :1]
    return a["particle"], np.column_stack([np.abs(v[:, 0] / u[:, 0] - 1), np.abs(v[:, 1] / u[:, 1] - 1), off[:, 0].max(1), off[:, 1:].max((1, 2))]), u[:, 2:], v[:, 2:]


if __name__ == "__main__":
    a, b = map(load, sys.argv[1:3])
    print(len(a), "hands of one,", len(b), "of the other; missing:", sorted(set(a) ^ set(b)))
    with ProcessPoolExecutor() as pool:
        who, off, u, v = (np.concatenate(q) for q in zip(*pool.map(compare, [(a[k], b[k]) for k in sorted(set(a) & set(b))])))
    print(len(who), "particles of", hybrid.REAL.size * hybrid.IMAG.size * len(hybrid.SHAPES) * hybrid.X.size)
    slim = np.maximum(hybrid.SHAPES[:, 0], 1 / hybrid.SHAPES[:, 0])[who[:, 1]]
    x, n = hybrid.X[who[:, 2]], hybrid.REAL[who[:, 0] // hybrid.IMAG.size]
    k, ratio = hybrid.IMAG[who[:, 0] % hybrid.IMAG.size], hybrid.SHAPES[who[:, 1], 0]
    exact = (off == 0).all(1)
    print(f"alike to the last digit written: {exact.mean():.1%}")
    for j, name in enumerate(NAMES):
        q = off[:, j]
        w = q.argmax()
        print(f"{name:11} median {np.median(q):.1e}  99 % {np.quantile(q, 0.99):.1e}  worst {q.max():.1e} at n {n[w]:.2f} k {k[w]:.3f} ratio {ratio[w]:.3f} x {x[w]:.2f}")
    print("worst by size: ", " ".join(f"{hybrid.X[i]:.1f}: {off[who[:, 2] == i].max(initial=0):.0e}" for i in range(0, 54, 6)), f"{hybrid.X[53]:.1f}: {off[who[:, 2] == 53].max(initial=0):.0e}")
    print("worst by shape:", " ".join(f"{q:.2f}: {off[slim == q].max(initial=0):.0e}" for q in np.unique(slim)))
    for j, c in enumerate(hybrid.CHECKS):
        keep = k == 0 if c == "energy" else np.ones(len(k), bool)
        print(f"{c:11} worst {u[keep, j].max():.2e} and {v[keep, j].max():.2e}; the new one more than twice worse and above 1e-6 in {((v[keep, j] > 2 * u[keep, j]) & (v[keep, j] > 1e-6)).sum()} particles")
    print("the ten that differ most:")
    for w in np.argsort(off.max(1))[::-1][:10]:
        print(f"  n {n[w]:.2f} k {k[w]:.3f} ratio {ratio[w]:.3f} x {x[w]:.2f}:", " ".join(f"{q:.1e}" for q in off[w]), "reciprocity", f"{u[w, 1]:.1e} {v[w, 1]:.1e}")
