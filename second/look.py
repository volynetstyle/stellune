"""K2, before the second table: two questions to the particles that are there already. Nothing is solved, and nothing is decided.

usage: look.py angles <dev.npz> <ours.npz>                    the light halfway between the angles: along a line, and as the sky program takes it
       look.py tail <dev.npz> <ours.npz> <compact.npz>        where the frozen formula may begin, index by index, by the first protocol's own rule
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator

ROOT = Path("lab/aerosol").resolve()
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import far
import hybrid
import k2
import kernel

SHAPES = tuple(tuple(map(float, s)) for s in hybrid.SHAPES)
COMPACT = tuple(tuple(map(float, s)) for s in kernel.COMPACT)
COS, HALF = np.cos(np.radians(k2.ANGLES)), np.cos(np.radians(k2.MIDDLE))
LIMITS = (*k2.HIGH[-1:], *k2.TAIL[:6])
ZONES = (0, 3), (3, 30), (30, 90), (90, 140), (140, 165), (165, 175), (175, 177), (177, 178), (178, 179), (179, 180), (180, 181)


def straight(p):
    lines = np.log(p)
    return np.exp((lines[..., 1:] + lines[..., :-1]) / 2)


def curve(p):
    """As sasktran2.legendre.compute_greek_coefficients takes a phase function between its angles."""
    return PchipInterpolator(COS[::-1], p[..., ::-1], axis=-1)(HALF[::-1])[..., ::-1]


def angles(path, table):
    d, t = np.load(path), np.load(table)
    whole = t["matrix"][:, :, : k2.LOW.size, 0]
    x = np.concatenate([k2.LOW, k2.HIGH])
    day = d["day"][:, :, : x.size]
    old = d["x"]
    for a, (n, k) in enumerate(k2.JOINT):
        i, j = int(np.abs(hybrid.REAL - n).argmin()), int(np.abs(hybrid.IMAG - k).argmin())
        good = d["good"][i, j][-8:]
        own = np.concatenate([whole[int(np.abs(k2.REAL - n).argmin()), int(np.abs(k2.IMAG - k).argmin())], d["m"][i, j, -8:, 0]])
        middle = np.concatenate([d["halves"][a][:, 0], d["middle"][a][:, 0]])
        use = np.r_[np.ones(k2.LOW.size, bool), good]
        print(f"\n{k2.index(n, k)}: sizes above 40 with every particle right: {' '.join(f'{v:.0f}' for v in k2.HIGH[good])}")
        near, exact = day[:, :, use] @ own[use], day[:, :, use] @ middle[use]
        for name, way in (("line in the angle, of ln P11", straight), ("the sky program's curve in the cosine", curve)):
            off = way(near) / exact - 1
            worst = np.abs(off).max((0, 1))
            rings = np.abs(kernel.ring(k2.MIDDLE, np.log1p(off))).max()
            top = np.argsort(-worst)[:6]
            print(f"   {name:40} any direction {100 * worst.max():5.2f} %, a ring {100 * rings:5.3f} %; worst at", ", ".join(f"{k2.MIDDLE[q]:g} ({100 * worst[q]:.2f})" for q in top), "| from 176.5 on, %:", " ".join(f"{100 * v:.2f}" for v in worst[-4:]))
        for s in np.flatnonzero(good):
            p, e = own[k2.LOW.size + s], middle[k2.LOW.size + s]
            print(f"      x {k2.HIGH[s]:5.1f}, from 176.5 on, %: line", " ".join(f"{100 * v:+6.1f}" for v in (straight(p) / e - 1)[-4:]), "| curve", " ".join(f"{100 * v:+6.1f}" for v in (curve(p) / e - 1)[-4:]))


def trials(x, m, right, n, shapes):
    """What the formula misses at the last four sizes with every particle right at every k, made from eight sizes before the first, the second ...
    of them: [k, start, try, angle]; the number of sizes that are right; the four sizes."""
    last = int(np.argmin(right)) if not right.all() else x.size
    tries, off = [last - 4 + q for q in range(4)], np.zeros((hybrid.IMAG.size, 4, 4, k2.ANGLES.size))
    for b, first in enumerate(tries):
        near = slice(first - 8, first)
        make = far.formula(x[near], m[:, near], n, hybrid.IMAG, shapes)
        for q in range(b, 4):
            for j, k in enumerate(hybrid.IMAG):
                off[j, b, q] = make(float(k), float(x[tries[q]]))[2][0] / m[j, tries[q], 0] - 1
    return off, last, x[tries]


def one(job):
    """At one real index: what the formula misses inside the exact sizes, how much light is above a size, and from where on both together
    are small enough."""
    path, table, few, i = job
    d, c = np.load(path), np.load(few)
    n, x, m = float(hybrid.REAL[i]), d["x"], d["m"][i]
    off, last, tries = trials(x, m, d["good"][i].all(0), n, SHAPES)
    assert np.allclose(c["real"], hybrid.REAL) and np.allclose(c["imag"], hybrid.IMAG) and c["x"][-1] < k2.HIGH[0]
    short = trials(np.concatenate([c["x"], k2.HIGH]), np.concatenate([c["matrix"][i], d["few"][i]], 1), np.r_[np.ones(c["x"].size, bool), d["few_good"][i].all(0)], n, COMPACT)[0]
    near = slice(last - 8, last)
    make = far.formula(x[near], m[:, near], n, hybrid.IMAG, SHAPES)
    whole = np.load(table)["matrix"][int(np.abs(k2.REAL - n).argmin()), :, : k2.LOW.size, 0]
    light = np.zeros((hybrid.IMAG.size, k2.X.size, k2.ANGLES.size))
    for j, k in enumerate(hybrid.IMAG):
        b = int(np.abs(k2.IMAG - k).argmin())
        light[j, : k2.LOW.size] = whole[b]
        for s, v in enumerate((*k2.HIGH, *k2.TAIL)):
            at = np.flatnonzero(np.abs(x[:last] - v) < 1e-3)
            light[j, k2.LOW.size + s] = m[j, at[0], 0] if at.size else make(float(k), float(v))[2][0]
    day = d["day"]
    part = np.zeros((hybrid.IMAG.size, len(LIMITS), k2.ANGLES.size))
    for j in range(hybrid.IMAG.size):
        all_ = day @ light[j]
        for q, limit in enumerate(LIMITS):
            high = k2.X > limit * 1.02
            part[j, q] = (day[:, :, high] @ light[j, high] / all_).max((0, 1))
    return n, x[last - 1], tries, off, part, short


def tail(path, table, few):
    with ProcessPoolExecutor(4) as pool:
        rows = list(pool.map(one, [(path, table, few, i) for i in range(hybrid.REAL.size)]))
    zone = lambda v: [np.abs(v[..., (k2.ANGLES >= lo) & (k2.ANGLES < hi)]).max() for lo, hi in ZONES]
    head = " ".join(f"{lo:>4}-{min(hi, 180):<4}" for lo, hi in ZONES)
    print("1. what the frozen formula misses inside the exact sizes, all shapes: the largest over ten trials (four starts, up to four sizes further), %")
    print(" " * 14 + head)
    for n, last, tries, off, part, short in rows:
        print(f"n {n:.2f}: right up to {last:.1f}, tried at", " ".join(f"{v:.1f}" for v in tries))
        for j, k in enumerate(hybrid.IMAG):
            print(f"  k {k:<7g} all" + " ".join(f"{100 * v:9.1f}" for v in zone(off[j])))
            print(f"            few" + " ".join(f"{100 * v:9.1f}" for v in zone(short[j])))
    print("\n2. n 1.32 and 1.36, nothing absorbed, by trial: start, size, the error at 170 ... 180 degrees, %")
    for n, last, tries, off, part, short in rows[:2]:
        for b in range(4):
            for q in range(b, 4):
                print(f"  {n:.2f} made up to {tries[b] / np.exp(0.1):5.1f} at {tries[q]:5.1f}:", " ".join(f"{100 * v:+6.1f}" for v in off[0, b, q][-11:]))
    print("\n3. share of the light above a size, the worst day and wavelength, %")
    for n, last, tries, off, part, short in rows:
        for j, k in enumerate(hybrid.IMAG):
            for q, limit in enumerate(LIMITS):
                if q == 0 or (k <= 0.003 and part[j, q][-11:].max() > 0.003):
                    print(f"  {n:.2f} + {k:<7g} above {limit:5.1f}: " + " ".join(f"{100 * v:9.2f}" for v in zone(part[j, q])))
    print("\n4. share times the largest error of that index (1.), of all shapes or of the compact ones, any direction, %, by where the tail begins; from where on it is at most 0.5 (the first protocol) / 0.4 / 0.3")
    print("                  ", " ".join(f"{v:6.1f}" for v in LIMITS))
    for n, last, tries, off, part, short in rows:
        for j, k in enumerate(hybrid.IMAG):
            both = part[j] * np.maximum(np.abs(off[j]).max((0, 1)), np.abs(short[j]).max((0, 1)))
            begin = " / ".join(next((f"{LIMITS[q]:.0f}" for q in range(len(LIMITS)) if both[q].max() <= ask), "none") for ask in (5e-3, 4e-3, 3e-3))
            print(f"  {n:.2f} + {k:<7g}i  ", " ".join(f"{100 * v.max():6.2f}" for v in both), f"  from {begin}; at", " ".join(f"{k2.ANGLES[v.argmax()]:g}" for v in both))
    print("\n5. the known references with every particle right: share above 89 times the error of the formula made from 44 ... 89, by zone, %")
    d = np.load(path)
    for e, (n, k) in enumerate(k2.ENDS):
        i, j = int(np.abs(hybrid.REAL - n).argmin()), int(np.abs(hybrid.IMAG - k).argmin())
        part = rows[i][4][j, 0]
        groups = (("all", SHAPES, d["m"][i][:, -8:], d["good"][i][:, -8:], k2.WHOLE, d["whole_m"][e], d["whole_good"][e]), ("compact", COMPACT, d["few"][i], d["few_good"][i], k2.COMPACT, d["compact_m"][e], d["compact_good"][e]))
        for name, shapes, m, good, sizes, exact, fine in groups:
            if not good.all():
                print(f"  {k2.index(n, k)}, {name}: a wrong particle among the sizes the formula is made from")
                continue
            make = far.formula(k2.HIGH, m, n, hybrid.IMAG, shapes)
            for a, v in enumerate(sizes):
                if fine[a]:
                    o = make(float(k), float(v))[2][0] / exact[a, 0] - 1
                    print(f"  {k2.index(n, k)}, {name:7} x {v:5.1f}: " + " ".join(f"{100 * q:5.2f}" for q in zone(o * part)), "| error alone", " ".join(f"{100 * q:5.1f}" for q in zone(o)))


if __name__ == "__main__":
    dict(angles=angles, tail=tail)[sys.argv[1]](*sys.argv[2:])
