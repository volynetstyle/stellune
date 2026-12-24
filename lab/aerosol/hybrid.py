"""Our own table of spheroids. It is a hybrid: numerically exact up to x = 40 (tmatrix.rs), an approximate tail of larger sizes above.

usage: hybrid.py deal <deal.json> <hands>                      who computes which particle: index x shape x size, shared by cost
       hybrid.py job <tmatrix> <deal.json> <number> <out folder>   four hands, a thread each
       hybrid.py table <folder> <out.npz>                           all the hands together, and the tail

The shapes and their shares are AERONET's published ones (spheroids.py), half flat, half long. At the training sites the larger
particles give 1 to 3 % of dust's light beyond 3 degrees and 10 to 20 % nearer to the Sun. In the tail the light is taken apart: what
the shadow diffracts is computed for each size (Fraunhofer, over all turns), and what goes through and is reflected keeps the angles
it has at 30 ... 40, its sum falling with size as it does there. tools/kernel.py says how good that is.
"""

import hashlib
import heapq
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import spheroids

REAL = np.round(np.arange(1.32, 1.601, 0.04), 2)
IMAG = np.array([0.0, 0.001, 0.003, 0.008, 0.018, 0.04, 0.08])
STEP = 0.1
X = np.round(0.2 * np.exp(STEP * np.arange(54)), 6)  # to 40.07: exact
LARGER = np.round(0.2 * np.exp(STEP * np.arange(54, 72)), 6)  # to 242: the tail
SHAPES = np.array([(q, s / spheroids.SHARE.sum() / 2) for e, s in zip(spheroids.RATIO, spheroids.SHARE) for q in (e, 1 / e)])  # ratio, share
CHECKS = ("energy", "reciprocity", "forward")
DIGITS = 28, 64  # lost at most by pairs and by fours; beyond that sixes (amendment 8)
GATES = dict(energy=1e-3, reciprocity=1e-3, forward=1e-5)  # amendments 4 and 7; energy only where nothing is absorbed


def solve(program, n, k, sizes, out, shapes=SHAPES, angles=spheroids.ANGLES, more=0, density=1.1, inside=False, threads=os.cpu_count()):
    """A run of the solver; its file holds a line for each size. Inside: energy is judged together with what the field within absorbs."""
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    a, b = out.with_suffix(".shapes"), out.with_suffix(".angles")
    a.write_text("".join(f"{float(e)!r} {float(s)!r}\n" for e, s in shapes))
    b.write_text("\n".join(repr(float(v)) for v in angles))
    subprocess.run([program, repr(float(n)), repr(float(k)), a, ",".join(repr(float(x)) for x in sizes), b, out, str(threads), str(more), str(density), str(DIGITS[0]), str(int(inside)), str(DIGITS[1])], check=True)
    return read(out)


def read(path):
    """x, extinction, scattering, {check: worst of the shapes}, elements [size, 6, angle]."""
    q = np.loadtxt(path, ndmin=2)
    assert np.isfinite(q).all(), path
    return q[:, 0], q[:, 1], q[:, 2], dict(zip(CHECKS, q[:, 3:6].T)), q[:, 6:].reshape(len(q), 6, -1)


def shadow(x, shapes=SHAPES):
    """Of spheroids of equal volume in all turns: mean shadow and what it diffracts (mean over the sphere = the shadow), in the
    units of the table."""
    from scipy.special import j1

    nodes, weights = np.polynomial.legendre.leggauss(32)
    turn, wt = (nodes + 1) / 2, weights / 2  # cos of the axis to the light
    psi, wp = (nodes + 1) * np.pi / 4, weights / 2
    angle = np.radians(spheroids.ANGLES)
    area, light = 0.0, 0.0
    for ratio, share in shapes / [1, shapes[:, 1].sum()]:
        across = x * ratio ** (-1 / 3)
        other = np.sqrt((ratio * across) ** 2 * (1 - turn**2) + (across * turn) ** 2)
        g = np.pi * across * other
        reach = np.sqrt((across * np.cos(psi)) ** 2 + (other[:, None] * np.sin(psi)) ** 2)
        u = np.maximum(reach[..., None] * np.sin(angle), 1e-9)
        one = (2 * j1(u) / u * (1 + np.cos(angle)) / 2) ** 2
        light = light + share * np.einsum("t,p,tpa->a", wt * g**2 / np.pi, wp, one)
        area += share * wt @ g
    volume = 4 / 3 * np.pi * x**3
    return area / volume, light / volume


def tail(sizes, ext, sca, m, larger=LARGER, shapes=SHAPES):
    """Larger sizes of one index, from what is exact below."""
    last, long = np.arange(len(sizes) - 4, len(sizes)), np.arange(len(sizes) - 8, len(sizes))
    below = [shadow(sizes[i], shapes) for i in long]
    a = np.array([s[0] for s in below])
    rest = (sca[long] - a) / a  # through and reflected, a share of the shadow
    slope = min(np.polyfit(sizes[long], np.log(rest), 1)[0], 0.0)
    level = np.exp(np.mean(np.log(rest) - slope * sizes[long]))
    edge = np.mean((ext[last] - 2 * a[-4:]) / a[-4:] * sizes[last] ** (2 / 3))
    form = np.zeros(m.shape[1:])
    for i, (area, light) in zip(last, below[-4:]):
        q = m[i].copy()
        q[[0, 2, 3, 5]] -= light
        form += q / (sca[i] - area) / last.size
    out = []
    for x in larger:
        area, light = shadow(x, shapes)
        # the share that is left cannot fall below what the surface alone reflects, about a twentieth of the shadow
        share = max(level * np.exp(slope * x), min(0.05, rest[-1]))
        q = form * share * area
        q[[0, 2, 3, 5]] += light
        out.append((area * (2 + edge * x ** (-2 / 3)), area * (1 + share), q))
    return [np.array(v) for v in zip(*out)]


def straight(m):
    """What must hold of [size, 6, angle] straight on and straight back, over P11: rotation and reciprocity ask for it."""
    p11, p12, p22, p33, p34, p44 = np.moveaxis(m, 1, 0)
    on, back = 0, -1
    odd = [p22[:, on] - p33[:, on], p12[:, on], p34[:, on]], [p44[:, back] - p11[:, back] + 2 * p22[:, back], p33[:, back] + p22[:, back], p12[:, back], p34[:, back]]
    return max(np.abs(odd[0] / p11[:, on]).max(), np.abs(odd[1] / p11[:, back]).max())


def cost(n, k, ratio, x):
    """Seconds on one thread, about: only for dealing the work out, no result depends on it. The waves are those of tmatrix.rs, the
    times those of a whole table and of the first particles in sixes (INFRA.md)."""
    slim, long = max(ratio, 1 / ratio) - 1, x * max(ratio ** (2 / 3), ratio ** (-1 / 3))
    waves = long + 4.05 * long ** (1 / 3) + 0.25 * x * slim + 2 + 14.5 * ((n - 1.32) / 0.28) ** 1.5 + (1 + 4.5 * slim**0.7 * max(x - 24, 0) / 16 if ratio > 1 else 0)
    lost = waves * np.log10(slim + 1)
    solved = 8.3e-7 * waves**3.3 if lost < DIGITS[0] else 1.05e-6 * waves**3.75 if lost < DIGITS[1] else 9.4e-6 * waves**3.66
    return solved + 1e-6 * waves**3.35


def deal(path, hands):
    """Every particle of the table, index x shape x size, to one of the hands: the dearest first, each to the hand that has the least.
    Made once and read by all, so that no two machines can deal differently."""
    each = [(cost(n, k, r, x), i * IMAG.size + j, s, a) for i, n in enumerate(REAL) for j, k in enumerate(IMAG) for s, r in enumerate(SHAPES[:, 0]) for a, x in enumerate(X)]
    held, heap = [[] for _ in range(int(hands))], [(0.0, h) for h in range(int(hands))]
    for c, *particle in sorted(each, reverse=True):
        load, h = heapq.heappop(heap)
        held[h].append(particle)
        heapq.heappush(heap, (load + c, h))
    load = [q for q, _ in heap]
    print(f"{len(each)} particles, {sum(load) / 3600:.1f} hours of a thread; a hand has {min(load) / 60:.1f} to {max(load) / 60:.1f} min")
    Path(path).write_text(json.dumps(held))


def hand(program, path, number, out):
    """What one hand holds, on one thread, each particle by itself."""
    groups = {}
    for i, s, a in json.loads(Path(path).read_text())[number]:
        groups.setdefault((i, s), []).append(a)
    rows = []
    for (i, s), sizes in groups.items():
        n, k = REAL[i // IMAG.size], IMAG[i % IMAG.size]
        _, e, q, checks, m = solve(program, n, k, X[sizes], Path(out) / f"work{number}" / "one.txt", [(SHAPES[s, 0], 1.0)], threads=1)
        rows += [([i, s, a], [e[at], q[at], *(checks[c][at] for c in CHECKS)], m[at]) for at, a in enumerate(sizes)]
    np.savez_compressed(Path(out) / f"hand{number}.npz", particle=[r[0] for r in rows], sums=[r[1] for r in rows], matrix=[r[2] for r in rows])


def gather(folder):
    """The mixtures of the shapes, as the solver itself makes them, from all the hands: [index, size, ...]. No particle may be missing or come twice."""
    count = np.zeros((REAL.size * IMAG.size, len(SHAPES), X.size), int)
    sums, matrix = np.zeros((len(count), X.size, 5)), np.zeros((len(count), X.size, 6, spheroids.ANGLES.size))
    for f in sorted(Path(folder).glob("**/hand*.npz")):
        d = np.load(f)
        for (i, s, a), v, m in zip(d["particle"], d["sums"], d["matrix"]):
            assert np.isfinite(v).all() and np.isfinite(m).all(), (i, s, a)
            count[i, s, a] += 1
            share = SHAPES[s, 1]
            sums[i, a, :2] += share * v[:2]
            sums[i, a, 2:] = np.maximum(sums[i, a, 2:], v[2:])
            matrix[i, a] += share * m
    assert (count == 1).all(), f"{(count == 0).sum()} particles missing, {(count > 1).sum()} come twice"
    return sums, matrix


def table(folder, path):
    sums, mixed = gather(folder)
    shape = (REAL.size, IMAG.size, X.size + LARGER.size)
    ext, sca, matrix = np.zeros(shape), np.zeros(shape), np.zeros((*shape, 6, spheroids.ANGLES.size), np.float32)
    seen = {c: np.zeros((REAL.size, IMAG.size, X.size)) for c in CHECKS}
    ends = 0
    for i, n in enumerate(REAL):
        for j, k in enumerate(IMAG):
            (e, s, *worst), m = sums[i * IMAG.size + j].T, mixed[i * IMAG.size + j]
            checks = dict(zip(CHECKS, worst))
            assert (m[:, 0] > 0).all() and (s <= e * 1.001).all(), (n, k)
            for c in CHECKS:
                seen[c][i, j] = checks[c]
            ends = max(ends, straight(m))
            more = tail(X, e, s, m)
            ext[i, j], sca[i, j], matrix[i, j] = (np.concatenate(v) for v in zip((e, s, m), more))
    ok = True
    for c, gate in GATES.items():
        q = seen[c][:, :1] if c == "energy" else seen[c]
        at = np.unravel_index(q.argmax(), q.shape)
        good = q.max() < gate
        ok &= good
        print(f"{c:12} worst of {q.size * len(SHAPES)} particles {q.max():.1e} at n {REAL[at[0]]:.2f}, k {IMAG[at[1]]:.3f}, x {X[at[2]]:.1f}; gate {gate:.0e}:", "ok" if good else "FAILS")
        print("             by size:", " ".join(f"{X[a]:.0f}: {q[:, :, a].max():.0e}" for a in (0, 16, 23, 32, 39, 46, 49, 51, 52, 53)))
    print(f"{'ends':12} straight on and back, off what symmetry asks for by {ends:.1e} of P11; gate 1e-04:", "ok" if ends < 1e-4 else "FAILS")
    source = hashlib.sha256((Path(__file__).parent / "tmatrix.rs").read_bytes()).hexdigest()
    np.savez(path, real=REAL, imag=IMAG, x=np.concatenate([X, LARGER]), exact=X.size, angles=spheroids.ANGLES, ext=ext, sca=sca, matrix=matrix, cubic=True, solver=source, **seen)
    return ok and ends < 1e-4


if __name__ == "__main__":
    if sys.argv[1] == "deal":
        deal(*sys.argv[2:])
    elif sys.argv[1] == "job":  # four hands, one a thread
        program, path, number, out = sys.argv[2:]
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda h: hand(program, path, h, out), range(4 * int(number), 4 * int(number) + 4)))
    else:
        print("the solver's gates:", "all passed" if table(*sys.argv[2:]) else "NOT passed")
