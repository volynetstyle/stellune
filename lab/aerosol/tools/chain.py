"""K3, stages 3 to 8 (K3_CHAIN.md): from our optics to AERONET's phase functions, a link at a time.

usage: chain.py test
       chain.py balls <aeronet folder> <balls.npz> [8]    the 120 retrievals of spheres of stage 2, once; with 8 the next 120
       chain.py line <balls.npz>                      the straight line between sizes (amendment 1), against what we do
       chain.py spheres <balls.npz> [kernels.npz]     Mie, the rules of the kernels, the kernels
       chain.py days <aeronet folder> <days.npz>      the 40 days of 7.1 at every station, once
       chain.py optics <solver> <days.npz> <folder> [shapes.txt]     our solver at the days' index: ours, and the kernels' shapes
       chain.py dust <days.npz> <folder> [spheroids.npz]    links 4 to 6 in every order, then the kernels
       chain.py theirs <days.npz> <spheroids.npz> <spheres.npz>    the kernels alone against AERONET

The rules are those of the retrieval's own look-up tables, learnt from GRASP's source and written anew here. The kernels themselves
stay on the computer they were read on (licence): without their file everything runs but the last link.
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import aeronet
import optics
import truth

BANDS, RINGS = truth.BANDS, ((3.2, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 180))
MADE_AT = 0.34  # um, the wavelength of the kernels
SIZES = np.exp(np.log(0.05) + truth.STEP * np.arange(-16, 25))  # their 41 radii; AERONET's 22 are the 17th to the 38th
DAY = slice(16, 38)
FULL = np.arange(181.0)
REAL = 1.33 + (np.arange(22) - 2) * 0.27 / 14  # their indices
IMAG = 0.0005 * 1000 ** (np.arange(15) / 14)
FINE = 28  # points to a step of ln r


def spline(nodes, at):
    """The cubic spline through values on the nodes, as a matrix [at, nodes]. At the ends its third derivative is that of the cubic
    through the last four values, which is the rule of the old library that the kernels' program uses."""
    n, d = len(nodes), np.diff(nodes)
    slope = (np.eye(n)[1:] - np.eye(n)[:-1]) / d[:, None]
    bend = np.diff(slope, axis=0)
    left, right = np.zeros((n, n)), np.zeros((n, n))
    for i in range(1, n - 1):
        left[i, i - 1 : i + 2], right[i] = (d[i - 1], 2 * (d[i - 1] + d[i]), d[i]), bend[i - 1]
    left[0, :2], left[-1, -2:] = (-d[0], d[0]), (d[-1], -d[-1])
    right[0] = d[0] ** 2 / (nodes[3] - nodes[0]) * (bend[1] / (nodes[3] - nodes[1]) - bend[0] / (nodes[2] - nodes[0]))
    right[-1] = -(d[-1] ** 2) / (nodes[-1] - nodes[-4]) * (bend[-1] / (nodes[-1] - nodes[-3]) - bend[-2] / (nodes[-2] - nodes[-4]))
    c = np.linalg.solve(left, right)
    i = np.clip(np.searchsorted(nodes, at, side="right") - 1, 0, n - 2)
    h, u = d[i][:, None], ((at - nodes[i]) / d[i])[:, None]
    e = np.eye(n)
    return (1 - u) * e[i] + u * e[i + 1] + h**2 * ((u**3 - u) * c[i + 1] + ((1 - u) ** 3 - (1 - u)) * c[i])


def triangles(nodes):
    """Fine radii and what each counts for in the unit triangle of every node, [node, radius]."""
    fine = np.exp(np.log(nodes[0]) + truth.STEP / FINE * np.arange(-FINE, FINE * len(nodes) + 1))
    return fine, np.maximum(1 - np.abs(np.log(fine / nodes[:, None])) / truth.STEP, 0) * truth.STEP / FINE


def mie(um, index, r, angles):
    """Of a volume of spheres of one size: extinction, scattering (1/um) and scattering x P11, [radius, angle]."""
    _, qext, qsca, s1, s2 = optics.spheres(um, index, r, angles)
    p = (np.abs(s1) ** 2 + np.abs(s2) ** 2) / 2 * (3 * (um / (2 * np.pi)) ** 2 / r**3)[:, None]
    return 0.75 * qext / r, 0.75 * qsca / r, p


@lru_cache(None)
def direct(um, index, angles):
    """Triangles at AERONET's 22 radii, summed at the wavelength itself."""
    r, w = triangles(truth.RADII)
    return [w @ q for q in mie(um, index, r, np.array(angles))]


@lru_cache(None)
def made(index):
    """Triangles at the kernels' 41 radii and their wavelength, whole degrees."""
    r, w = triangles(SIZES)
    return [w @ q for q in mie(MADE_AT, index, r, FULL)]


@lru_cache(None)
def carry(um):
    return spline(SIZES / MADE_AT, SIZES[DAY] / um)


@lru_cache(None)
def turn(angles):
    return spline(FULL, np.array(angles))


def by_rule(kernel, um, angles):
    """Kernels carried to another wavelength at the same x and to the angles asked for."""
    ext, sca, p = kernel
    to, scale = carry(um), MADE_AT / um
    p = np.exp(np.log(p) @ turn(angles).T)
    return to @ ext * scale, ext_less(ext, sca, to) * scale, np.exp(to @ np.log(p)) * scale


def ext_less(ext, sca, to):
    """Extinction and absorption are carried, scattering is what is left."""
    return to @ ext - to @ (ext - sca)


def norm(angles, p):
    """The mean over the sphere with ln P straight between the angles: exact for that line, on quarter degrees as they do."""
    t = np.linspace(0, 180, 721)
    q = np.exp(np.interp(t, angles, np.log(p))) * np.sin(np.radians(t))
    w = np.ones(721) * 2 / 3
    w[1::2], w[[0, -1]] = 4 / 3, 1 / 3
    return w @ q * np.radians(0.25) / 2


def between(index):
    """The kernels' indices around this one: a line in n and in ln k."""
    i = int(np.clip(np.searchsorted(REAL, index.real) - 1, 0, REAL.size - 2))
    j = int(np.clip(np.searchsorted(IMAG, abs(index.imag)) - 1, 0, IMAG.size - 2))
    u = (index.real - REAL[i]) / (REAL[i + 1] - REAL[i])
    v = np.log(abs(index.imag) / IMAG[j]) / np.log(IMAG[j + 1] / IMAG[j])
    return [(i + a, j + b, (u if a else 1 - u) * (v if b else 1 - v)) for a in (0, 1) for b in (0, 1)]


def rings(angles, ln):
    return [ln[(angles >= lo) & (angles <= hi)].mean() for lo, hi in RINGS]


VARIANTS = ("Mie, direct", "+ 5, sizes", "+ 6, norm", "+ 5 and 6", "+ 5, 6 and 7, index", "the kernels, by all rules")


def ball(job):
    """One retrieval of spheres: extinction over AERONET's, albedo less AERONET's, ln P11 by ring, for every variant and band."""
    sizes, index, ext0, ssa0, own, angles, path = job
    kernels = read(path) if path else None
    out = np.full((len(VARIANTS), len(BANDS), 2 + len(RINGS)), np.nan)
    key = tuple(angles)
    for b, nm in enumerate(BANDS):
        um, m = nm / 1000, complex(index[0][b], -index[1][b])
        near = between(m)
        straight, ruled = direct(um, m, key), by_rule(made(m), um, key)
        mixed = [sum(w * by_rule(made(complex(REAL[i], -IMAG[j])), um, key)[q] for i, j, w in near) for q in range(3)]
        theirs = [sum(w * by_rule([a[i, j] for a in kernels], um, key)[q] for i, j, w in near) for q in range(3)] if kernels else None
        for v, (k, own_norm) in enumerate(((straight, True), (ruled, True), (straight, False), (ruled, False), (mixed, False), (theirs, False))):
            if k is None:
                continue
            ext, sca, p = (sizes @ q for q in k)
            p = p / (sca if own_norm else norm(angles, p))
            out[v, b] = [ext / ext0[b] - 1, sca / ext - ssa0[b], *rings(angles, np.log(p / own[b]))]
    return out


@lru_cache(None)
def read(path):
    """The kernels by [n, k]: extinction, scattering, scattering x P11. Only on the computer where they were read."""
    t = np.load(path)
    assert np.allclose(t["x"] * MADE_AT / 2 / np.pi, SIZES, rtol=1e-4) and np.allclose(t["real"], REAL, atol=1e-5) and np.allclose(t["imag"][1:], IMAG, rtol=1e-4)
    return [t["ext"][:, 1:], t["sca"][:, 1:], t["matrix"][0][:, 1:]]


def say(v):
    return f"{100 * np.median(v):+6.2f} ({100 * np.quantile(v, 0.05):+6.2f} to {100 * np.quantile(v, 0.95):+6.2f})"


def balls(folder, out, first=0):
    import k3

    names = ("sizes", "index", "ext", "albedo", "own", "angles")
    np.savez(out, **{n: np.array(v) for n, v in zip(names, zip(*k3.balls(folder, int(first))))})


def spheres(taken, path=None):
    t = np.load(taken)
    order = np.argsort(t["angles"][0])
    jobs = [(s, i, e, w, o[:, order], a[order], path) for s, i, e, w, o, a in zip(*(t[n] for n in ("sizes", "index", "ext", "albedo", "own", "angles")))]
    with ProcessPoolExecutor(8) as pool:
        got = np.array(list(pool.map(ball, jobs, chunksize=2)))
    print(f"{len(got)} retrievals of spheres; ours against AERONET's, %, median (5 % to 95 %)")
    for v, name in enumerate(VARIANTS):
        if np.isnan(got[:, v]).any():
            continue
        print(f"\n{name}: largest median of extinction over the bands {100 * np.abs(np.median(got[:, v, :, 0], 0)).max():.2f} %, of a ring {100 * np.abs(np.median(got[:, v, :, 2:], 0)).max():.2f} %")
        for b, nm in enumerate(BANDS):
            print(f"  {nm:4} nm: extinction {say(got[:, v, b, 0])}  albedo {say(got[:, v, b, 1])}  rings", *(f"{100 * np.median(got[:, v, b, 2 + r]):+6.2f}" for r in range(len(RINGS))))
    print("\nwhat each link does, % of extinction and of the rings, median of the change")
    for name, a, b in (("5, sizes", 0, 1), ("6, norm", 0, 2), ("6, after 5", 1, 3), ("7, index", 3, 4), ("values of the kernels", 4, 5)):
        d = got[:, b] - got[:, a]
        if np.isfinite(d).all():
            for k, nm in enumerate(BANDS):
                print(f"  {name:22} {nm:4} nm: {100 * np.median(d[:, k, 0]):+6.2f}   ", *(f"{100 * np.median(d[:, k, 2 + r]):+6.2f}" for r in range(len(RINGS))))
    return got


def by_line(kernel, um, angles):
    """Amendment 1: from size to size a straight line in ln x and in ln of extinction, absorption and scattering x P11; from angle to
    angle one in ln P11."""
    ext, sca, p = kernel
    to = np.apply_along_axis(lambda e: np.interp(np.log(SIZES[DAY] / um), np.log(SIZES / MADE_AT), e), 0, np.eye(SIZES.size))
    carried = [np.exp(to @ np.log(np.maximum(q, 1e-30))) * MADE_AT / um for q in (ext, ext - sca)]
    ln = np.array([np.interp(angles, FULL, row) for row in np.log(p)])
    return carried[0], carried[0] - carried[1], np.exp(to @ ln) * MADE_AT / um


def line_ball(job):
    sizes, index, ext0, ssa0, own, angles = job
    out = np.full((3, len(BANDS), 2 + len(RINGS)), np.nan)
    for b, nm in enumerate(BANDS):
        um, m, key = nm / 1000, complex(index[0][b], -index[1][b]), tuple(angles)
        for v, (k, on_angles) in enumerate(((direct(um, m, key), False), (by_rule(made(m), um, key), True), (by_line(made(m), um, key), True))):
            ext, sca, p = (sizes @ q for q in k)
            p = p / (norm(angles, p) if on_angles else sca)
            out[v, b] = [ext / ext0[b] - 1, sca / ext - ssa0[b], *rings(angles, np.log(p / own[b]))]
    return out


def line(taken):
    t = np.load(taken)
    order = np.argsort(t["angles"][0])
    jobs = [(s, i, e, w, o[:, order], a[order]) for s, i, e, w, o, a in zip(*(t[n] for n in ("sizes", "index", "ext", "albedo", "own", "angles")))]
    with ProcessPoolExecutor(8) as pool:
        got = 100 * np.array(list(pool.map(line_ball, jobs, chunksize=3)))
    print(f"{len(got)} retrievals of spheres; ours against AERONET's, %, median and [95 % of the absolute values]; rings", *(f"{lo:g}-{hi:g}" for lo, hi in RINGS))
    most = lambda v, c: np.abs(np.median(got[:, v][:, :, c], 0)).max()
    for v, name in enumerate(("direct sum, as we do", "kernels, spline in x (links 5 and 6)", "kernels, straight line in ln of both")):
        print(f"\n{name}: largest median of extinction {most(v, slice(0, 1)):.2f}, of a ring {most(v, slice(2, None)):.2f}")
        for b, nm in enumerate(BANDS):
            q = got[:, v, b]
            print(f"  {nm:4} nm: extinction", f"{np.median(q[:, 0]):+5.2f} [{np.quantile(np.abs(q[:, 0]), 0.95):.2f}]", f" albedo {np.median(q[:, 1]):+5.2f}  rings", *(f"{np.median(q[:, 2 + r]):+5.2f} [{np.quantile(np.abs(q[:, 2 + r]), 0.95):.2f}]" for r in range(len(RINGS))))
    spread = lambda v, b: np.quantile(np.abs(got[:, v, b, 6]), 0.95)
    first = most(2, slice(0, 1)) <= 0.5 and all(spread(2, b) <= spread(0, b) / 2 for b in (1, 2))
    print(f"\nthe line is nearer to AERONET's arithmetic than ours: {'YES' if first else 'NO'};  it is AERONET's, every ring within 0.5 %: {'YES' if first and most(2, slice(2, None)) <= 0.5 else 'NO'}")


def days(folder, out):
    with ProcessPoolExecutor(5) as pool:
        got = [d for part in pool.map(station, [(folder, s) for s in aeronet.AIR]) for d in part]
    np.savez(out, **{n: np.array([d[n] for d in got]) for n in got[0]})
    print(len(got), "days")


def station(job):
    """The days that describe.py takes, in its order."""
    folder, name = job
    rows, (angles, own) = aeronet.full(folder, name), truth.phase(folder, name)
    out = []
    for t in aeronet.candidates(folder, name):
        r = rows[t]
        if t not in own or not np.isfinite(own[t][440]).all() or not np.isfinite(r["Refractive_Index-Real_Part[440nm]"]):
            continue
        out.append(dict(
            site=name, sizes=[r[f"{x:.6f}"] for x in truth.RADII], ball=r["Sphericity_Factor(%)"] / 100, angles=angles, own=[own[t][b] for b in BANDS],
            index=[[r[f"Refractive_Index-{q}_Part[{b}nm]"] for b in BANDS] for q in ("Real", "Imaginary")],
            ext=[r[f"AOD_Extinction-Total[{b}nm]"] for b in BANDS], albedo=[r[f"Single_Scattering_Albedo[{b}nm]"] for b in BANDS]))
        if len(out) == 40:
            break
    return out


DUST = ("Banizoumbou", "Dakar", "Solar_Village")
SMALL = np.round(0.2 * np.exp(-0.1 * np.arange(31, 0, -1)), 7)  # down to the first of the 41 radii
LARGE = np.round(0.2 * np.exp(0.1 * np.arange(54, 85)), 6)  # and up to the last
BY_BAND = 0, 1  # 440 nm, the control, and 675 nm


def node(d, b):
    """The kernels' index next to the median of the days of dust."""
    of = np.isin(d["site"], DUST)
    n, k = np.median(d["index"][of, 0, b]), np.exp(np.median(np.log(d["index"][of, 1, b])))
    return int(np.abs(REAL - n).argmin()), int(np.abs(np.log(IMAG / k)).argmin())


def shapes_of(path):
    import hybrid

    return hybrid.SHAPES if path is None else np.loadtxt(path)


def optics_of(program, taken, out, shapes=None):
    import hybrid

    d, out = np.load(taken), Path(out)
    for b in BY_BAND:
        i, j = node(d, b)
        for name, path in (("ours", None), ("theirs", shapes)):
            if name == "theirs" and path is None:
                continue
            s = shapes_of(path)
            x, ext, sca, odd, m = hybrid.solve(program, REAL[i], IMAG[j], np.concatenate([SMALL, hybrid.X]), out / f"{name}-{BANDS[b]}.txt", s, threads=8)
            more = hybrid.tail(x, ext, sca, m, LARGE, s)
            np.savez(out / f"{name}-{BANDS[b]}.npz", x=np.concatenate([x, LARGE]), ext=np.concatenate([ext, more[0]]), sca=np.concatenate([sca, more[1]]), p=np.concatenate([m, more[2]])[:, 0])
            print(f"{BANDS[b]} nm, {REAL[i]:.4f} + {IMAG[j]:.5f}i, {name}: worst reciprocity {odd['reciprocity'].max():.1e}", flush=True)


class Sizes:
    """Optics by size at one index: a straight line in ln x, as truth.Spheroids has it."""

    def __init__(self, path):
        import spheroids

        t = np.load(path)
        self.lnx, self.of, self.angles = np.log(t["x"]), (t["ext"], t["sca"], t["p"]), spheroids.ANGLES

    def __call__(self, um, nodes, angles):
        r, w = triangles(nodes)
        k = 2 * np.pi / um
        at = np.log(k * r)
        j = np.clip(np.searchsorted(self.lnx, at) - 1, 0, self.lnx.size - 2)
        u = np.clip((at - self.lnx[j]) / (self.lnx[j + 1] - self.lnx[j]), 0, 1)
        ext, sca, p = (k * (w * (1 - u) @ q[j] + w * u @ q[j + 1]) for q in self.of)
        return ext, sca, np.exp(np.array([np.interp(angles, self.angles, np.log(row)) for row in p]))


CARRIED = {"spline": by_rule, "line": by_line}  # links 5 and 5b


def variant(sizes, um, angles, way, on_angles):
    """ln of extinction and of P11 by ring for one day, with link 5 (or 5b) and link 6 off or on."""
    ext, sca, p = CARRIED[way](sizes(MADE_AT, SIZES, FULL), um, tuple(angles)) if way in CARRIED else sizes(um, truth.RADII, angles)

    def day(v):
        q = v @ p
        return [np.log(v @ ext), *rings(angles, np.log(q / (norm(angles, q) if on_angles else v @ sca)))]

    return day


def dust(taken, folder, kernels_path=None):
    from itertools import permutations, product

    d, folder = np.load(taken), Path(folder)
    order = np.argsort(d["angles"][0])
    angles = d["angles"][0][order]
    shapes = ("ours", "theirs") if (folder / "theirs-675.npz").exists() else ("ours",)
    show = lambda q: " ".join(f"{x:+6.2f}" for x in q[1:]) + f"   extinction {q[0]:+6.2f}"
    for b in (1, 0):
        nm, um = BANDS[b], BANDS[b] / 1000
        i, j = node(d, b)
        optic = {s: Sizes(folder / f"{s}-{nm}.npz") for s in shapes}
        make = {key: variant(optic[key[0]], um, angles, *key[1:]) for key in product(shapes, ("direct", *CARRIED), (False, True))}
        one = [a[i, j] for a in read(kernels_path)] if kernels_path else None
        print(f"\n=== {nm} nm, spheroids alone, index {REAL[i]:.4f} + {IMAG[j]:.5f}i for all days; %, median of 40 days; rings", *(f"{lo:g}-{hi:g}" for lo, hi in RINGS))
        for site in DUST:
            v = d["sizes"][d["site"] == site]
            got = {key: 100 * np.array([f(row) for row in v]) for key, f in make.items()}
            start = got[shapes[0], "direct", False]
            for way in CARRIED:
                links = [("4, shapes", 0, shapes[-1]), (f"5{'b' if way == 'line' else ''}, sizes, {way}", 1, way), ("6, norm", 2, True)]
                for link, at, _ in links[len(shapes) == 1 :]:
                    steps = []
                    for path in permutations([q[1:] for q in links]):
                        key = [shapes[0], "direct", False]
                        for k, to in path:
                            old = tuple(key)
                            key[k] = to
                            if k == at:
                                steps.append(np.median(got[tuple(key)] - got[old], 0))
                    steps = np.array(steps)
                    print(f"{site:14} link {link:18}", *(f"{steps[:, c].min():+6.2f}..{steps[:, c].max():+5.2f}" for c in range(1, 7)), f"  extinction {steps[:, 0].min():+5.2f}..{steps[:, 0].max():+5.2f}")
                print(f"{site:14} {'5 and 6 together   ' if len(shapes) == 1 else '4, 5 and 6 together'}      {show(np.median(got[shapes[-1], way, True] - start, 0))}")
                if one:
                    ext, _, p = CARRIED[way](one, um, tuple(angles))
                    end = 100 * np.array([[np.log(row @ ext), *rings(angles, np.log(row @ p / norm(angles, row @ p)))] for row in v])
                    print(f"{site:14} 2 and 3, the kernels     {show(np.median(end - got[shapes[-1], way, True], 0))}")
                    print(f"{site:14} the whole way            {show(np.median(end - start, 0))}\n")
        if one:
            ours = optic[shapes[-1]](MADE_AT, SIZES, FULL)
            print("by size, the same triangles, shapes and index: ours over the kernels, %")
            for s in range(41):
                x = 2 * np.pi * SIZES[s] / MADE_AT
                if 0.3 < x < 400:
                    print(f"   x {x:7.2f}  extinction {100 * (ours[0][s] / one[0][s] - 1):+6.2f}  scattering {100 * (ours[1][s] / one[1][s] - 1):+6.2f}  rings", *(f"{100 * q:+7.2f}" for q in rings(FULL, np.log(ours[2][s] / one[2][s]))))


def theirs(taken, spheroids_path, spheres_path):
    """Stage 8: the kernels by their own rules, each day's own index and spheres, against what AERONET publishes."""
    d = np.load(taken)
    order = np.argsort(d["angles"][0])
    angles = d["angles"][0][order]
    for way, f in CARRIED.items():
        for b in BY_BAND:
            nm, um = BANDS[b], BANDS[b] / 1000
            off = []
            for v, share, index, own, ext0, ssa0 in zip(*(d[n] for n in ("sizes", "ball", "index", "own", "ext", "albedo"))):
                total = [0.0, 0.0, 0.0]
                for part, path in ((share, spheres_path), (1 - share, spheroids_path)):
                    kernels = read(path)
                    for i, j, w in between(complex(index[0][b], -index[1][b])):
                        for k, q in enumerate(f([a[i, j] for a in kernels], um, tuple(angles))):
                            total[k] = total[k] + part * w * (v @ q)
                ext, sca, p = total
                off.append([ext / ext0[b] - 1, *rings(angles, np.log(p / norm(angles, p) / own[b][order])), sca / ext - ssa0[b]])
            off = 100 * np.array(off)
            med = np.array([np.median(off[d["site"] == s], 0) for s in aeronet.AIR])
            print(f"\n{way}, {nm} nm: largest median of a ring {np.abs(med[:, 1:7]).max():.2f} %, of extinction {np.abs(med[:, 0]).max():.2f} %, of albedo {np.abs(med[:, 7]).max():.2f}")
            for s, m in zip(aeronet.AIR, med):
                print(f"   {s:18}", *(f"{x:+6.2f}" for x in m[1:7]), f"  extinction {m[0]:+6.2f}  albedo {m[7]:+6.2f}")


def test():
    """The rules on functions whose answer is known; no light in it."""
    x = SIZES / MADE_AT
    at = SIZES[DAY] / 0.675
    print("spline: a cubic is given back within", np.abs(spline(x, at) @ (1 + x + 0.1 * x**2 - 0.01 * x**3) / (1 + at + 0.1 * at**2 - 0.01 * at**3) - 1).max())
    from scipy.interpolate import CubicSpline

    f = np.sin(np.log(x))
    print("against scipy's, whose ends are other: inside", np.abs(spline(x, at) @ f - CubicSpline(x, f)(at)).max(), " on the nodes", np.abs(spline(x, x) - np.eye(41)).max())
    r, w = triangles(truth.RADII)
    v = np.random.default_rng(1).random(22)
    print("triangles: the volume", abs((v @ w).sum() / (v.sum() * truth.STEP) - 1), " radii", np.abs(SIZES[DAY] / truth.RADII - 1).max())
    t = np.sort(np.concatenate([[0, 90, 180], np.degrees(np.arccos(np.polynomial.legendre.leggauss(80)[0]))]))
    print("norm: of an even light", norm(t, np.ones(83)) - 1, "; the indices", REAL[[0, 2, 16]], IMAG[[0, -1]])


if __name__ == "__main__":
    dict(test=test, line=line, balls=balls, spheres=spheres, days=days, optics=optics_of, dust=dust, theirs=theirs)[sys.argv[1]](*sys.argv[2:])
