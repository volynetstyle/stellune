"""K2, before the second table: what the lines that were spoilt by wrong particles say when only right ones take part. Up to x = 66 every stored
particle is right; above that both sides of every comparison take the frozen formula. It decides nothing, nothing is solved.

usage: early.py nodes <folder with all parts> <ours.npz> <aeronet folder> <number of a real index, 0 ... 7> <out.npz>     the table between the k
       early.py lines <folder with all parts> <ours.npz> <aeronet folder> <folder of those>                              nodes and step of size
       early.py rings <dev.npz> <compact.npz>                                                                            the tail's rings, by trial
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path("lab/aerosol").resolve()
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import far
import hybrid
import k2
import kernel
import truth
from hybrid import SHAPES

RIGHT = k2.HIGH[:5]  # 44 ... 66
LAST = np.concatenate([hybrid.X[-3:], RIGHT])
ABOVE = k2.X[k2.X > 67]
AT = np.searchsorted(k2.LOW, hybrid.X[-3:] - 1e-6)
HALVES = [np.concatenate([b[b < 66], b[b > 66]]) for b in k2.BETWEEN]


def exact(got, low, n):
    """Extinction, scattering, elements [imaginary index, the last eight right sizes, ...] at one real index of the old table."""
    out = []
    for k in map(float, hybrid.IMAG):
        d, high = low["table", n, k], k2.mixed(got, n, k, RIGHT)
        thin = d["matrix"][AT][..., ::2] if d["matrix"].shape[-1] == k2.FINE.size else d["matrix"][AT]
        out.append([np.concatenate([a, b]) for a, b in zip((d["ext"][AT], d["sca"][AT], thin), high)])
    return [np.array(v) for v in zip(*out)]


def one(job):
    e, n, ks = job
    return far.finer(LAST, *e, n, hybrid.IMAG, ABOVE, ks, SHAPES)


def nodes(folder, path, aeronet_folder, number, out):
    n = float(hybrid.REAL[int(number)])
    e = exact(k2.gathered(folder)[0], k2.lows(folder), n)
    with ProcessPoolExecutor(4) as pool:
        rows = list(pool.map(one, [(e, n, k2.IMAG[i::4]) for i in range(4)]))
    m = np.zeros((k2.IMAG.size, *rows[0][2].shape[1:]))
    for i in range(4):
        m[i::4] = rows[i][2]
    np.savez_compressed(out, m=m[:, 3:, 0], old=e[2])


def lines(folder, path, aeronet_folder, made):
    got, low = k2.gathered(folder)[0], k2.lows(folder)
    rows = [np.load(next(Path(made).glob(f"**/nodes{i}.npz"))) for i in range(hybrid.REAL.size)]
    t = truth.Spheroids(path)
    start = k2.LOW.size
    ours = np.zeros((k2.REAL.size, k2.IMAG.size, k2.X.size, k2.ANGLES.size))
    ours[:, :, :start] = t.matrix[:, :, :start, 0]
    for i, n in enumerate(k2.REAL):
        for b, w in truth.four(hybrid.REAL, n):
            ours[i, :, start:] += w * rows[b]["m"]
    every = np.sort(np.concatenate([k2.X, *k2.BETWEEN]))
    (day, half), _ = k2.weights([k2.X, every], aeronet_folder)
    use = start + RIGHT.size

    def light(head, near, exact_):
        off = near / exact_ - 1
        worst = np.abs(off).max((0, 1))
        top = np.argsort(-worst)[:4]
        print(f"{head:34} a ring {100 * np.abs(kernel.ring(k2.ANGLES, np.log1p(off))).max():6.3f} % (gate 0.5)   any direction {100 * worst.max():6.3f} % (gate 2), worst at", ", ".join(f"{k2.ANGLES[q]:g} ({100 * worst[q]:.2f})" for q in top), flush=True)

    for n, k in k2.PLACES:
        near = sum(w * ours[a, b] for a, b, w in t.nodes(complex(n, -k)))
        true = np.concatenate([low["places", n, k]["matrix"][:, 0], k2.mixed(got, n, k, RIGHT)[2][:, 0], near[use:]])
        light(f"between the nodes {k2.index(n, k)}", day @ near, day @ true)
        for a in (start - 14, start - 1, start, start + 2, start + 4):
            o = near[a] / true[a] - 1
            print(f"      x {k2.X[a]:5.1f}: a ring {100 * np.abs(kernel.ring(k2.ANGLES, np.log1p(o))).max():5.2f} %, any direction {100 * np.abs(o).max():5.1f} % at {k2.ANGLES[np.abs(o).argmax()]:g}")
    shapes = tuple(tuple(map(float, s)) for s in SHAPES)
    for n, k in k2.JOINT:
        a, b = int(np.abs(k2.REAL - n).argmin()), int(np.abs(k2.IMAG - k).argmin())
        i = int(np.abs(hybrid.REAL - n).argmin())
        make = far.formula(LAST, rows[i]["old"], n, hybrid.IMAG, shapes)
        between = np.concatenate(k2.BETWEEN[1:])
        here = between[between < 66]
        true = {float(x): p for x, p in zip(k2.X, ours[a, b])} | {float(x): p for x, p in zip(k2.BETWEEN[0], low["half the step", n, k]["matrix"][:, 0])}
        true |= {float(x): p for x, p in zip(here, k2.mixed(got, n, k, here)[2][:, 0])} | {float(x): make(k, float(x))[2][0] for x in between[between > 66]}
        light(f"step of size {k2.index(n, k)}", day @ ours[a, b], half @ np.array([true[float(x)] for x in every]))


def rings(path, few):
    d, t = np.load(path), np.load(few)
    print("the tail's formula tried inside the exact sizes, where every particle is right: extinction, scattering, every ring, %; the gates are 1, 2, 10")
    for n, k in k2.ENDS:
        i, j = int(np.abs(hybrid.REAL - n).argmin()), int(np.abs(hybrid.IMAG - k).argmin())
        whole = [d[q][i] for q in ("ext", "sca", "m")]
        c = t["x"].size
        # the compact shapes: K1's particles to 40, and the eight sizes above; their extinction is not kept up to 40
        small = np.concatenate([t["matrix"][i], d["few"][i]], 1)
        for name, shapes, x, m, good in (("all", SHAPES, d["x"], whole[2], d["good"][i]), ("compact", kernel.COMPACT, np.concatenate([t["x"], k2.HIGH]), small, np.concatenate([np.ones((7, c), bool), d["few_good"][i]], 1))):
            shapes = tuple(tuple(map(float, s)) for s in shapes)
            right = good.all(0)
            last = int(np.argmin(right)) if not right.all() else x.size
            worst = np.zeros((3, 8))
            for first in range(last - 4, last):
                near = slice(first - 8, first)
                make = far.formula(x[near], m[:, near], n, hybrid.IMAG, shapes)
                for q in range(first, last):
                    e, s, p = make(k, float(x[q]))
                    r = kernel.ring(k2.ANGLES, np.log1p(p[0] / m[j, q, 0] - 1))
                    sca = np.trapezoid(m[j, q, 0] * np.sin(np.radians(k2.ANGLES)), np.radians(k2.ANGLES)) / 2
                    worst[0, :6] = np.maximum(worst[0, :6], np.abs(r))
                    worst[1, 0] = max(worst[1, 0], abs(s / sca - 1))
                    if name == "all":
                        worst[1, 1] = max(worst[1, 1], abs(e / whole[0][j, q] - 1))
            print(f"  {k2.index(n, k):12} {name:8} up to {x[last - 1]:5.1f}: rings", " ".join(f"{100 * v:5.1f}" for v in worst[0, :6]), f"; scattering {100 * worst[1, 0]:.2f}" + (f"; extinction {100 * worst[1, 1]:.2f}" if name == "all" else ""), flush=True)


if __name__ == "__main__":
    dict(nodes=nodes, lines=lines, rings=rings)[sys.argv[1]](*sys.argv[2:])
