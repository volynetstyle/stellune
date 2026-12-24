"""K3, the last cycle (K3_CHAIN.md, amendment 2): what is left between a table and AERONET, by mixture, share, size, angle and index.

usage: rest.py <days.npz> <table.npz>                       a table by our own rules
       rest.py <days.npz> <spheroids.npz> <spheres.npz>     the kernels by their own rules; only on the computer where they are

days.npz comes from chain.py days. The rest is 100 x the mean of ln(ours / AERONET's) of the phase function in a ring, as in 7.1.
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import chain
import optics
import spheroids
import truth

EDGES = np.array([0, 6, 14, 22, 40, np.inf])  # groups of size parameter
BANDS = (440, 675)
FAR = 120
FLOOR = 1e-30
table = lru_cache(None)(truth.Spheroids)


def parts(job):
    """One day in one band: the light of unit shares, spheres first and then spheroids by group of size, [6, angle], and their scattering."""
    sizes, real, imag, um, angles, path, balls, way = job
    m, k = complex(real, -imag), 2 * np.pi / um
    if balls:
        x, light = k * truth.RADII, np.zeros((6, angles.size))
        for g, file in enumerate((balls, path)):
            for i, j, w in chain.between(m):
                p = chain.CARRIED[way]([a[i, j] for a in chain.read(file)], um, tuple(angles))[2]
                for e in range(5) if g else [slice(None)]:
                    of = (x >= EDGES[e]) & (x < EDGES[e + 1]) if g else e
                    light[1 + e if g else 0] += w * sizes[of] @ p[of]
        return light, None
    r = truth.TRIANGLES
    v = np.interp(np.log(r), truth.NODES, np.concatenate([[0.0], sizes, [0.0]]))
    _, s, p = optics.ensemble(um, m, r, v.copy(), spheroids.ANGLES)
    got = [table(path)(um, m, r, v * ((k * r >= a) & (k * r < b))) for a, b in zip(EDGES, EDGES[1:])]
    fine = np.array([s * p[0], *(q[2][0] for q in got)])
    return np.exp([np.interp(angles, spheroids.ANGLES, np.log(np.maximum(q, FLOOR))) for q in fine]), np.array([s, sum(q[1] for q in got)])


def mixed(light, scattering, share, angles):
    """The six parts of the phase function for this share of spheres; their sum has the mean 1 over the sphere."""
    p = light * np.array([share, *[1 - share] * 5])[:, None]
    return p / (chain.norm(angles, p.sum(0)) if scattering is None else share * scattering[0] + (1 - share) * scattering[1])


def rest(p, own, of):
    return 100 * np.log(p.sum(0)[of] / own[of]).mean()


def rank(v):
    return np.argsort(np.argsort(v)).astype(float)


def mixture(f, r, site):
    """The rest against the spheres' share f of the light: a term for each kind and one for both at once."""
    basis, all_days = np.stack([f, 1 - f, f * (1 - f)], 1), np.arange(r.size)
    fit = lambda i: np.linalg.lstsq(basis[i], r[i], rcond=None)[0] / [1, 1, 4]
    names, rng = np.unique(site), np.random.default_rng(1)
    where = {s: np.flatnonzero(site == s) for s in names}
    lo, hi = np.quantile([fit(np.concatenate([where[s] for s in rng.choice(names, names.size)])) for _ in range(2000)], [0.05, 0.95], 0)
    print("a. mixture:", *(f"{n} {m:+.2f} ({x:+.2f} to {y:+.2f})" for n, m, x, y in zip(("spheres", "spheroids", "at half and half besides"), fit(all_days), lo, hi)))
    print("   right by the rule:", "YES" if abs(fit(all_days)[2]) < 0.5 or lo[2] * hi[2] < 0 else "NO")
    for a, z in ((0, 0.05), (0.05, 0.2), (0.2, 0.4), (0.4, 0.6), (0.6, 0.8), (0.8, 0.95), (0.95, 1.01)):
        of = (f >= a) & (f < z)
        if of.sum():
            print(f"   spheres give {100 * a:3.0f} to {min(100 * z, 100):3.0f} % of the light: {of.sum():3} days, rest {np.median(r[of]):+6.2f}")


def report(d, order, angles, got, b):
    nm, far = BANDS[b], angles >= FAR
    share, own, site = d["ball"], d["own"][:, b][:, order], d["site"]
    P = np.array([mixed(*g, c, angles) for g, c in zip(got, share)])
    r = np.array([rest(p, o, far) for p, o in zip(P, own)])
    f = (P[:, 0] / P.sum(1))[:, far].mean(1)
    dust = np.isin(site, chain.DUST)
    print(f"\n=== {nm} nm, beyond {FAR} deg; median rest", *(f"{s} {np.median(r[site == s]):+.2f}" for s in chain.DUST), f"  all 600 days {np.median(r):+.2f}")

    mixture(f, r, site)

    print("b. share of spheres in dust:", end="")
    for name, factor in (("none", 0), ("as published", 1), ("twice", 2)):
        q = np.array([rest(mixed(*g, min(c * factor, 1), angles), o, far) if t else np.nan for g, c, o, t in zip(got, share, own, dust)])
        print(f"  {name}", *(f"{np.median(q[site == s]):+.2f}" for s in chain.DUST), end="")

    near, rng = (P[:, :, far] / own[:, None, far]).mean(2)[dust], np.random.default_rng(1)  # what each part gives of AERONET's light
    factors = lambda i: 100 * (np.linalg.lstsq(near[i, 1:], 1 - near[i, 0], rcond=None)[0] - 1)
    again = np.array([factors(rng.integers(0, len(near), len(near))) for _ in range(2000)])
    lo, hi = np.quantile(again, [0.05, 0.95], 0)
    print("\nc. sizes: x, share of the light, change that the days ask for (5 to 95 %)")
    for g, m in enumerate(factors(np.arange(len(near)))):
        print(f"   {EDGES[g]:3.0f} to {EDGES[g + 1]:3.0f}: {100 * np.median(near[:, 1 + g] / near.sum(1)):5.1f} %   {m:+7.1f} ({lo[g]:+.1f} to {hi[g]:+.1f})")
    left = 100 * (near[:, 0] + near[:, 1:] @ (1 + factors(np.arange(len(near))) / 100) - 1)
    print(f"   left then, 95 % of the days {np.quantile(np.abs(left), 0.95):.2f}; before {np.quantile(np.abs(100 * (near.sum(1) - 1)), 0.95):.2f}")

    print("   not foreseen, looked at after the result: test a again, with these five numbers of the dust put on every day of every station")
    one = np.concatenate([[1.0], 1 + factors(np.arange(len(near))) / 100])
    mixture(f, np.array([rest(p * one[:, None], o, far) for p, o in zip(P, own)]), site)

    by = 100 * np.log(P.sum(1) / own)
    print("d. angles: median rest of dust, by station")
    for a in range(0, angles.size, 3):
        print(f"   {angles[a]:6.1f}", *(f"{np.median(by[site == s, a]):+7.2f}" for s in chain.DUST))
    print("e. index: rank correlation of the rest with n and with k:", *(f"{s} {np.corrcoef(rank(r[site == s]), rank(d['index'][site == s, 0, b]))[0, 1]:+.2f} {np.corrcoef(rank(r[site == s]), rank(d['index'][site == s, 1, b]))[0, 1]:+.2f}" for s in chain.DUST))


def main(taken, path, balls=None):
    d = np.load(taken)
    d = {n: d[n] for n in d.files}
    order = np.argsort(d["angles"][0])
    angles = d["angles"][0][order]
    for way in ("spline", "line") if balls else (None,):
        if way:
            print(f"\n################ kernels, {way}")
        for b, nm in enumerate(BANDS):
            jobs = [(v, i[0][b], i[1][b], nm / 1000, angles, path, balls, way) for v, i in zip(d["sizes"], d["index"])]
            with ProcessPoolExecutor(8) as pool:
                report(d, order, angles, list(pool.map(parts, jobs, chunksize=15)), b)


if __name__ == "__main__":
    main(*sys.argv[1:])
