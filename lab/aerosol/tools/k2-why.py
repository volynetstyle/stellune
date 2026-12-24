"""K2: why tools/k2.py would not write the table, that is, where its light is not above zero or it scatters more than it takes away. A diagnosis
only: it changes nothing and decides nothing. far.py and k2.py are used as they were frozen; here their parts are kept apart.

usage: k2-why.py <folder with all parts>
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import far
import hybrid
import k2
from truth import four

SIZES = np.concatenate([k2.HIGH, k2.TAIL])
EXACT = k2.HIGH.size


def pieces(job):
    """At one old real index, [part, imaginary index, size, angle]: outside, through, what the cubic adds; and extinction, scattering."""
    n, (ext, sca, m) = job
    shapes = tuple(tuple(map(float, s)) for s in k2.SHAPES)
    more = far.through(k2.HIGH, m, n, hybrid.IMAG, shapes)

    def made(k, x):
        area, e, light = far.outside(float(x), float(n), float(k), shapes)
        out, thr = area * light[0], area * more(k, x)[0]
        return np.array([out, thr]), np.array([e, np.trapezoid((out + thr) * np.sin(far.ANGLE), far.ANGLE) / 2])

    known = [[made(k, x) for x in k2.HIGH] for k in hybrid.IMAG]
    left = np.array([[m[i, s, 0] - known[i][s][0].sum(0) for s in range(EXACT)] for i in range(hybrid.IMAG.size)])
    short = np.array([[np.array([ext[i, s], sca[i, s]]) - known[i][s][1] for s in range(EXACT)] for i in range(hybrid.IMAG.size)])
    light, sums = np.zeros((3, k2.IMAG.size, SIZES.size, far.ANGLE.size)), np.zeros((2, k2.IMAG.size, SIZES.size))
    for i, k in enumerate(k2.IMAG):
        for s, x in enumerate(SIZES):
            light[:2, i, s], sums[:, i, s] = made(k, x)
        for b, w in four(np.sqrt(hybrid.IMAG), np.sqrt(k)):
            light[2, i, :EXACT] += w * left[b]
            sums[:, i, :EXACT] += w * short[b].T
    return light, sums


def spans(where):
    """Angles as runs of neighbours."""
    runs = np.split(where, np.flatnonzero(np.diff(where) > 1) + 1)
    return ", ".join(f"{k2.ANGLES[r[0]]:g}" + (f"-{k2.ANGLES[r[-1]]:g}" if r.size > 1 else "") for r in runs)


def main(folder):
    got, low, empty = k2.complete(folder)
    assert not empty
    print("\nup to x = 40, all 195 indices")
    for (what, n, k), d in low.items():
        p = d["matrix"][:, 0]
        if what == "table" and not ((p > 0).all() and (d["sca"] <= d["ext"] * 1.02).all()):
            print(f"  {n} + {k}i: {(~(p > 0)).sum()} values of light not above zero, scattering over extinction up to {(d['sca'] / d['ext']).max():.4f}")
    with ProcessPoolExecutor(4) as pool:
        light, sums = (np.array(v) for v in zip(*pool.map(pieces, [(n, k2.solved(got, n)) for n in hybrid.REAL])))
    old = lambda grid, v: "old" if np.isin(v, grid) else "new"
    full = np.zeros((k2.REAL.size, *light.shape[1:]))
    both = np.zeros((k2.REAL.size, *sums.shape[1:]))
    for i, n in enumerate(k2.REAL):
        for b, w in four(hybrid.REAL, n):
            full[i] += w * light[b]
            both[i] += w * sums[b]
    whole = full.sum(1)
    again = k2.finer((hybrid.REAL[0], k2.solved(got, hybrid.REAL[0])))
    print("the same as far.finer at the first index:", np.allclose(whole[0], again[2][:, :, 0], rtol=1e-9, atol=1e-12))

    ratio = both[:, 1] / both[:, 0]
    print(f"\nscattering over extinction above x = 40: above 1.02 at {(ratio > 1.02).sum()} of {ratio.size} (index, size); not a number at {np.isnan(ratio).sum()}")
    for j in range(2):
        print(f"  k = {k2.IMAG[j]:g}, by real index and size\n   n    ", *(f"{x:6.1f}" for x in SIZES))
        for i, n in enumerate(k2.REAL):
            print(f"  {n:.2f}  ", *(f"{v:6.3f}" for v in ratio[i, j]))
    for i, j, s in np.argwhere(ratio > 1.02)[:40]:
        print(f"  {k2.REAL[i]:.2f} + {k2.IMAG[j]:g}i, x {SIZES[s]:.1f}: {ratio[i, j, s]:.4f}")

    bad = ~(whole > 0)
    print(f"\nlight not above zero above x = 40: {bad.sum()} of {bad.size} values, at {bad.any(-1).sum()} of {bad[..., 0].size} (index, size); not a number {np.isnan(whole).sum()}")
    print("  by real index:", *(f"{n:.2f}({old(hybrid.REAL, n)}):{c}" for n, c in zip(k2.REAL, bad.sum((1, 2, 3)))))
    print("  by imaginary index:", *(f"{k:g}({old(hybrid.IMAG, k)}):{c}" for k, c in zip(k2.IMAG, bad.sum((0, 2, 3)))))
    print("  by size:", *(f"{x:.1f}:{c}" for x, c in zip(SIZES, bad.sum((0, 1, 3)))))
    print("  by angle:", *(f"{a:g}:{c}" for a, c in zip(k2.ANGLES, bad.sum((0, 1, 2))) if c))
    places = sorted(np.argwhere(bad.any(-1)).tolist(), key=lambda q: whole[tuple(q)].min())
    for i, j, s in places[:60]:
        p = whole[i, j, s]
        a = int(p.argmin())
        around = np.median(np.abs(p[max(a - 6, 0) : a + 7]))
        print(f"  {k2.REAL[i]:.2f} + {k2.IMAG[j]:g}i, x {SIZES[s]:.1f} {'exact' if s < EXACT else 'tail'}: at {spans(np.flatnonzero(bad[i, j, s]))} deg; least {p[a]:.2e} at {k2.ANGLES[a]:g}, around it {around:.2e}, straight on {p[0]:.1e}")
    print("\nthe worst of them taken apart: light of the four old real indices with their weights; each = outside + through + cubic")
    for i, j, s in places[:: max(len(places) // 12, 1)][:12]:
        a = int(whole[i, j, s].argmin())
        print(f"  {k2.REAL[i]:.2f} + {k2.IMAG[j]:g}i, x {SIZES[s]:.1f}, {k2.ANGLES[a]:g} deg: {whole[i, j, s, a]:.3e}")
        for b, w in four(hybrid.REAL, k2.REAL[i]):
            print(f"      {hybrid.REAL[b]:.2f} x {w:+.4f}: {light[b, :, j, s, a].sum():+.3e} =", " ".join(f"{v:+.3e}" for v in light[b, :, j, s, a]))
    least = [(whole[:, :, s] / np.median(whole[:, :, s], (0, 1))).min() for s in range(SIZES.size)]
    print("\nleast light over the median of all indices in the same direction, by size:", *(f"{x:.0f}:{v:.3f}" for x, v in zip(SIZES, least)))


if __name__ == "__main__":
    main(sys.argv[1])
