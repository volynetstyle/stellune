"""K2, before the second table: what is known already, put together for trying the light near 180 degrees and the rule for the digits.
It decides nothing. Only stored particles are read; none is solved.

usage: dev.py make <folder with all parts> <aeronet folder> <dev.npz>
       dev.py digits <dev.npz>       reciprocity against waves, digits and shape
       dev.py rings <dev.npz>        what goes through near 180 degrees, by size
"""

import sys
from pathlib import Path

import numpy as np

ROOT = Path("lab/aerosol").resolve()
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import far
import hybrid
import k1
import k2

FIRST = 30  # of hybrid.X: from x = 4 on


def wrong(p, sums):
    return sums[3] > 1e-3 or sums[4] > 1e-5 or (p[1] == 0 and sums[2] > 1e-3)


def make(folder, aeronet_folder, out):
    got, low, empty = k2.complete(folder)
    assert not empty
    ns, ks = [float(n) for n in hybrid.REAL], [float(k) for k in hybrid.IMAG]
    ratios = [float(r) for r in hybrid.SHAPES[:, 0]]
    thin = lambda q: q[..., ::2] if q.shape[-1] == k2.FINE.size else q
    x = np.concatenate([hybrid.X[FIRST:], k2.HIGH])
    grid = lambda *shape: np.zeros((len(ns), len(ks), *shape))
    ext, sca, m, good = grid(x.size), grid(x.size), grid(x.size, 6, k2.ANGLES.size), np.ones((len(ns), len(ks), x.size), bool)
    few, fext, fsca = grid(k2.HIGH.size, 6, k2.ANGLES.size), grid(k2.HIGH.size), grid(k2.HIGH.size)
    fgood = np.ones((len(ns), len(ks), k2.HIGH.size), bool)
    shapes = np.zeros((len(ns), 2, len(ratios), k2.HIGH.size, k2.ANGLES.size))
    small = [float(hybrid.SHAPES[s, 0]) for s in k2.SMALL]
    for i, n in enumerate(ns):
        for j, k in enumerate(ks):
            d = low["table", n, k]
            at = np.searchsorted(k2.LOW, hybrid.X[FIRST:] - 1e-6)
            assert np.allclose(k2.LOW[at], hybrid.X[FIRST:])
            c = at.size
            ext[i, j, :c], sca[i, j, :c], m[i, j, :c] = d["ext"][at], d["sca"][at], thin(d["matrix"])[at]
            ext[i, j, c:], sca[i, j, c:], m[i, j, c:] = k2.mixed(got, n, k, k2.HIGH)
            fext[i, j], fsca[i, j], few[i, j] = k2.mixed(got, n, k, k2.HIGH, k2.SMALL)
            for a, v in enumerate(k2.HIGH):
                bad = [r for r in ratios if wrong((n, k, r, float(v)), got[(n, k, r, float(v)), "rule"][0])]
                good[i, j, c + a], fgood[i, j, a] = not bad, not set(bad) & set(small)
            if j < 2:
                shapes[i, j] = [[got[(n, k, r, float(v)), "rule"][1][0] for v in k2.HIGH] for r in ratios]
    beyond = {}
    for a, (n, k) in enumerate(k2.ENDS):
        for name, sizes, which in (("whole", k2.WHOLE, range(len(ratios))), ("compact", k2.COMPACT, k2.SMALL)):
            e, s, q = k2.mixed(got, n, k, sizes, which)
            ok = [not any(wrong((n, k, ratios[r], float(v)), got[(n, k, ratios[r], float(v)), "rule"][0]) for r in which) for v in sizes]
            for key, value in dict(ext=e, sca=s, m=q, good=np.array(ok)).items():
                beyond.setdefault(f"{name}_{key}", []).append(value)
    middle = np.array([k2.mixed(got, n, k, k2.HIGH, at=2)[2] for n, k in k2.JOINT])
    halves = np.array([low["table", n, k]["matrix"][..., 1::2] for n, k in k2.JOINT])
    rule = [(p, q[0]) for (p, run), q in got.items() if run == "rule"]
    table = np.array([[*p, k1.waves(p[0], p[2], p[3]), k1.lost(p[0], p[2], p[3]), *s] for p, s in rule])
    (day,), at = k2.weights([k2.X], aeronet_folder)
    np.savez_compressed(out, x=x, ext=ext, sca=sca, m=m, good=good, few=few, few_ext=fext, few_sca=fsca, few_good=fgood, shapes=shapes, middle=middle, halves=halves, particles=table, day=day, index=at, **{k: np.array(v) for k, v in beyond.items()})
    print(out, Path(out).stat().st_size / 1e6, "MB;", len(table), "particles")


def digits(path):
    t = np.load(path)["particles"]  # n k ratio x waves lost ext sca energy reciprocity forward took short
    n, k, ratio, x, waves, lost, odd, took = t[:, 0], t[:, 1], t[:, 2], t[:, 3], t[:, 4], t[:, 5], t[:, 9], t[:, 11]
    print("reciprocity beyond: ", *(f"{v:.0e}: {(odd > v).sum()}" for v in (1e-3, 1e-4, 1e-5, 1e-6, 1e-7)), "of", len(t))
    out = (lost < 28) | (lost >= 45)
    print("of those with fewer than 28 or from 45 lost on: ", *(f"{v:.0e}: {((odd > v) & out).sum()}" for v in (1e-3, 1e-4, 1e-5, 1e-6, 1e-7)), "of", out.sum())
    print("their hours of a thread, if solved again as they were:", *(f"{v:.0e}: {took[(odd > v) & out].sum() / 3600:.2f}" for v in (1e-3, 1e-4, 1e-5, 1e-6)))
    print("\nby shape, size and real index, where one of the k is beyond 1e-6: waves, lost, log10 of reciprocity from the least k on")
    for r in sorted(set(ratio.round(4))):
        for v in sorted(set(x[np.abs(ratio - r) < 1e-3].round(3))):
            for q in sorted(set(n.round(4))):
                here = (np.abs(ratio - r) < 1e-3) & (np.abs(x - v) < 1e-2) & (np.abs(n - q) < 1e-6)
                if here.any() and odd[here].max() > 1e-6:
                    order = np.argsort(k[here])
                    print(f"  {r:.3f} {v:7.2f} {q:.4f} {waves[here][0]:4.0f} {lost[here][0]:5.1f} |", " ".join(f"{np.log10(o):.1f}" for o in odd[here][order]))


def rings(path):
    d = np.load(path)
    x, angles = d["x"], far.DEGREES
    shapes = tuple(tuple(map(float, s)) for s in hybrid.SHAPES)
    from kernel import COMPACT

    compact = tuple(tuple(map(float, s)) for s in COMPACT)
    show = np.flatnonzero(angles >= 164)
    print("what goes through, over the mean shadow, by direction from 164 to 180 degrees; nothing absorbed; * with a wrong particle")
    for n in (1.32, 1.36, 1.40, 1.44, 1.52, 1.60):
        i = int(np.abs(hybrid.REAL - n).argmin())
        print(f"n {n:.2f}, all shapes")
        for a in range(x.size - 16, x.size):
            area, _, out = far.outside(float(x[a]), n, 0.0, shapes)
            r = d["m"][i, 0, a, 0] / area - out[0]
            print(f"  {x[a]:6.1f}{' ' if d['good'][i, 0, a] else '*'}", " ".join(f"{v:.3f}" for v in r[show]))
        if (n, 0.0) in k2.ENDS:
            e = k2.ENDS.index((n, 0.0))
            area, _, out = far.outside(float(k2.WHOLE[0]), n, 0.0, shapes)
            print(f"  {k2.WHOLE[0]:6.1f}{' ' if d['whole_good'][e, 0] else '*'}", " ".join(f"{v:.3f}" for v in (d["whole_m"][e, 0, 0] / area - out[0])[show]))
        print(f"n {n:.2f}, up to 2.2 : 1")
        for a, v in enumerate(k2.HIGH):
            area, _, out = far.outside(float(v), n, 0.0, compact)
            print(f"  {v:6.1f}{' ' if d['few_good'][i, 0, a] else '*'}", " ".join(f"{q:.3f}" for q in (d["few"][i, 0, a, 0] / area - out[0])[show]))
        if (n, 0.0) in k2.ENDS:
            for a, v in enumerate(k2.COMPACT):
                area, _, out = far.outside(float(v), n, 0.0, compact)
                print(f"  {v:6.1f}{' ' if d['compact_good'][e, a] else '*'}", " ".join(f"{q:.3f}" for q in (d["compact_m"][e, a, 0] / area - out[0])[show]))
    print("\nby shape, n 1.32, nothing absorbed: P11 x 4 / x ** 2 over the shadow of the sphere, 170 to 180 degrees; sizes", *(f"{v:.0f}" for v in k2.HIGH[[0, 3, 5, 7]]))
    for s, r in enumerate(hybrid.SHAPES[:, 0]):
        for a in (0, 3, 5, 7):
            print(f"  {r:.3f} {k2.HIGH[a]:5.1f}", " ".join(f"{v * k2.HIGH[a] * 4 / 3:.3f}" for v in d["shapes"][0, 0, s, a, angles >= 170]))
    # what the tail counts for near 180 degrees, by where it begins; the light above 66 by the formula, where particles are wrong
    print("\nshare of the light above a size, %, on the worst day (440 nm), at 170 175 177 178 179 180 degrees")
    for i, n in enumerate(hybrid.REAL):
        for j, k in enumerate(hybrid.IMAG[:3]):
            keep = x < 67
            near = np.flatnonzero(keep)[-8:]
            more = far.formula(x[near], d["m"][i][:, near], float(n), hybrid.IMAG, shapes)
            light = np.array([d["m"][i, j, a, 0] if d["good"][i, j, a] else more(float(k), float(v))[2][0] for a, v in enumerate(x)] + [more(float(k), float(v))[2][0] for v in k2.TAIL])
            # the day's weights are for 0.05 steps up to 40: put on every other size here
            every = np.concatenate([x, k2.TAIL])
            w = d["day"][0]
            lnx, to = np.log(k2.X), np.log(every)
            line = np.array([np.interp(lnx, to, np.eye(to.size)[q]) for q in range(to.size)])
            line[:, lnx < to[0]] = 0
            use = w @ line.T
            at = [int(np.abs(angles - v).argmin()) for v in (170, 175, 177, 178, 179, 180)]
            total = use @ light[:, at]
            row = []
            for limit in (88, 90, 100, 110, 121, 134, 148):
                high = every > limit
                row.append(" ".join(f"{100 * v:4.1f}" for v in (use[:, high] @ light[np.ix_(high, at)] / total).max(0)))
            print(f"  {n:.2f} + {k:g}i: from 89:", row[1], "| 98.5:", row[2], "| 109:", row[3], "| 120:", row[4], "| 133:", row[5], "| 147:", row[6])


if __name__ == "__main__":
    dict(make=make, digits=digits, rings=rings)[sys.argv[1]](*sys.argv[2:])
