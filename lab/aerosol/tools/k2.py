"""K2, the table against the solver: K2.md.

usage: k2.py share <table.npz> <aeronet folder> <days.npz>     what every size of a table counts for on the 600 training days, once
       k2.py compact <hands> <out.npz>                         the mixture of the compact shapes alone, from the particles of K1's table
       k2.py formula <table> <compact> <days> <folder> <out>   the formula of the tail on the spent references (folder/*beyond-0 ... 3), and x_e
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import far
import hybrid
import kernel
import spheroids
import truth

ANGLES = spheroids.ANGLES
LIMITS = 60, 73, 81, 89  # where the tail may begin


def site(job):
    import aeronet

    path, folder, name = job
    table, rows = truth.Spheroids(path), aeronet.full(folder, name)
    taken = aeronet.candidates(folder, name)[:40]
    return [[table.sizes(b / 1000, truth.TRIANGLES, truth.sizes(rows[t])) for t in taken] for b in kernel.BANDS], [[rows[t][f"Refractive_Index-{q}_Part[440nm]"] for q in ("Real", "Imaginary")] for t in taken]


def share(path, folder, out):
    """[band, day, size of the table], as kernel.days has it, and the index of every day at 440 nm."""
    import aeronet

    with ProcessPoolExecutor(8) as pool:
        got = list(pool.map(site, [(path, folder, s) for s in aeronet.AIR]))
    np.savez(out, weight=np.concatenate([np.array(g[0]) for g in got], 1), index=np.concatenate([g[1] for g in got]), x=np.load(path)["x"])
    print(sum(len(g[1]) for g in got), "days")


def above(weight, light, x, limit):
    """Share of the light that sizes above the limit give: [band, day, angle]."""
    high = x > limit * 1.02
    return weight[:, :, high] @ light[high] / (weight @ light)


def compact(folder, out):
    """[real, imaginary, size from 8.9 on, ...] of the shapes up to 2.2 : 1, as the solver mixes them itself."""
    ratio, share = hybrid.SHAPES.T
    use = np.isin(ratio, kernel.COMPACT[:, 0])
    first, count = 38, np.zeros((hybrid.REAL.size * hybrid.IMAG.size, hybrid.X.size), int)
    m = np.zeros((*count.shape, 6, ANGLES.size))
    for f in sorted(Path(folder).glob("**/hand*.npz")):
        d = np.load(f)
        for (i, s, a), q in zip(d["particle"], d["matrix"]):
            if use[s] and a >= first:
                m[i, a] += share[s] / share[use].sum() * q
                count[i, a] += 1
    assert (count[:, first:] == use.sum()).all()
    np.savez(out, real=hybrid.REAL, imag=hybrid.IMAG, x=hybrid.X[first:], matrix=m[:, first:].reshape(hybrid.REAL.size, hybrid.IMAG.size, -1, 6, ANGLES.size))


def off(ours, exact):
    """Signed errors of (extinction, scattering, elements) by size: extinction, scattering, P11 [size, angle]."""
    return ours[0] / exact[0] - 1, ours[1] / exact[1] - 1, ours[2][:, 0] / exact[2][:, 0] - 1


LAST = 8  # exact sizes that the formula is made from: a factor of two
ZONES = (0, 3), (3, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 150), (150, 170), (170, 181)


def trial(job):
    """The formula on one of the spent references: what there is to print of it, and the errors that the rule for x_e needs."""
    (n, k), number, path, few, days, folder = job
    folder, got = next(Path(folder).glob(f"*beyond-{number}")), []
    for name, table, shapes in (("all", path, hybrid.SHAPES), ("compact", few, kernel.COMPACT)):
        t = np.load(table)
        a, b = (int(np.abs(t[grid] - v).argmin()) for grid, v in (("real", n), ("imag", k)))
        last = int(np.abs(t["x"] - hybrid.X[-1]).argmin()) + 1
        x, ext, sca, _, m = hybrid.read(folder / f"beyond_{name}.txt")
        near = slice(last - LAST, last)
        got.append((x, *off([v[b] for v in far.tail(t["x"][near], t["matrix"][a][:, near].astype(float), n, t["imag"], x, shapes)], (ext, sca, m))))
        if name == "all":
            light = t["matrix"][a, b, :, 0].astype(float)
    x, ext, sca, p11 = (np.concatenate(v) for v in zip(*got))
    rings = kernel.ring(ANGLES, np.log1p(p11))
    said = [f"\n{n:.2f} + {k:g}i, from {LAST} exact sizes up to {hybrid.X[-1]:.0f}. By zone the mean error, %, and in brackets the largest in a direction", "    x    ext    sca  ring " + "".join(f"{lo:>6}-{min(hi, 180):<6}" for lo, hi in ZONES)]
    for i in range(len(x)):
        zones = [100 * p11[i, (ANGLES >= lo) & (ANGLES < hi)] for lo, hi in ZONES]
        said.append(f"{x[i]:5.1f} {100 * ext[i]:+6.2f} {100 * sca[i]:+6.2f} {100 * np.abs(rings[i]).max():5.1f} " + "".join(f"{z.mean():+6.1f} ({np.abs(z).max():2.0f}) " for z in zones) + ("  all shapes" if i == 0 else "  up to 2.2 : 1"))
    d = np.load(days)
    parts = [above(d["weight"], light, d["x"], v) * np.abs(p11).max(0) for v in LIMITS]
    where = [np.unravel_index(q.argmax(), q.shape) for q in parts]
    said.append("share of the light above x_e times the largest error, %: " + "; ".join(f"{v}: {100 * q.max():.2f} ({kernel.BANDS[w[0]]} nm, {ANGLES[w[2]]:g} deg)" for v, q, w in zip(LIMITS, parts, where)))
    return "\n".join(said), [q.max() for q in parts]


def formula(path, few, days, folder, out):
    with ProcessPoolExecutor(4) as pool:
        said, parts = zip(*pool.map(trial, [(index, i, path, few, days, folder) for i, index in enumerate(kernel.JOINT)]))
    worst = np.max(parts, 0)
    good = [v for v, q in zip(LIMITS, worst) if q <= 5e-3]
    said += (f"\nthe worst of the four: " + ", ".join(f"{v}: {100 * q:.2f} %" for v, q in zip(LIMITS, worst)) + f"; at most 0.5 % is asked. x_e = {good[0] if good else LIMITS[-1]}" + ("" if good else ", for none has it"),)
    print(*said, sep="\n")
    Path(out).write_text("\n".join(said).strip() + "\n", encoding="utf8")


if __name__ == "__main__":
    dict(share=share, compact=compact, formula=formula)[sys.argv[1]](*sys.argv[2:])
