"""What the table of spheroids has to show: PREREGISTRATION.md, amendments 7 and 8. Every part is a job of its own; verdict reads them all.

usage: kernel.py first <tmatrix> <0 ... 9> <out>       before the table: ten particles, by the rule and with more waves
       kernel.py order <tmatrix> <0 ... 3> <out>       more waves and more points, shape by shape; absorption from the field inside
       kernel.py nasa <tmatrix> <folder> <out>         Mishchenko's program; the folder holds tmd.lp.f, lpd.f and tmd.par.f of NASA GISS
       kernel.py dipoles <tmatrix> <adda> <out>        discrete dipoles
       kernel.py beyond <tmatrix> <0 ... 3> <out>      exact solutions above x = 40, that the table does not use
       kernel.py between <tmatrix> <0 ... 2> <out>     exact solutions at indices halfway between the table's
       kernel.py verdict <folder of all outs> <hybrid.npz> <aeronet folder>
"""

import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import hybrid
import spheroids

ORDER = ((1.32, 0.0), (1.60, 0.0), (1.52, 0.003), (1.60, 0.08))
SIZES = hybrid.X[[23, 39, 49, 53]]  # 2, 10, 27, 40
PUBLIC = ((5, 2, 1.5, 0), (5, 1 / 2, 1.5, 0.01), (10, 1.6, 1.53, 0.003), (10, 1 / 1.6, 1.33, 0), (3, 3, 1.6, 0), (3, 1 / 3, 1.4, 0.05), (20, 1.4, 1.6, 0.003), (20, 1 / 1.4, 1.5, 0))
DIPOLES = ((5, 1 / 2, 1.5, 0), (5, 2, 1.5, 0.02))
JOINT = ((1.52, 0.003), (1.44, 0.001), (1.60, 0.0), (1.52, 0.018))
HALF = ((1.46, 0.0018), (1.54, 0.0055), (1.58, 0.0125))
COMPACT = hybrid.SHAPES[np.maximum(hybrid.SHAPES[:, 0], 1 / hybrid.SHAPES[:, 0]) < 2.21]
# amendment 8: x, length over width, index; the six worst of the old table, the worst where pairs gave way to fours, three references
FIRST = tuple((hybrid.X[53], r, n, 0.0) for n in (1.60, 1.56) for r in (2.6, 3.0, 2.8))
FIRST += ((hybrid.X[48], 1 / 2.8, 1.52, 0.0), (hybrid.LARGER[0], 3.0, 1.60, 0.0), (hybrid.LARGER[3], 2.2, 1.60, 0.0), (hybrid.LARGER[3], 2.0, 1.60, 0.0))
RINGS = ((3.2, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 180))
BANDS = (440, 675, 870)
DEGREES = np.arange(181.0)
ELEMENTS = ("P11", "P12", "P22", "P33", "P34", "P44")


def say(out, what, value, gate, note=""):
    line = f"{what:66}{value:8.1e}  gate {gate:.0e}  {'ok   ' if value <= gate else 'FAILS'} {note}"  # an empty value fails
    print(line, flush=True)
    Path(out).mkdir(parents=True, exist_ok=True)
    with open(Path(out) / "verdict.txt", "a", encoding="utf8") as f:
        f.write(line + "\n")


def ring(angles, error):
    """Mean over every ring, as in the gate of 7.1; [..., angle] to [..., ring]."""
    return np.stack([error[..., (angles >= lo) & (angles <= hi)].mean(-1) for lo, hi in RINGS], -1)


def sound(out, what, checks):
    """Every exact solution used here has to pass the table's own gates."""
    for c in ("reciprocity", "forward"):
        say(out, f"{what}: {c}", checks[c].max(), hybrid.GATES[c])


def first(program, number, out):
    x, ratio, n, k = FIRST[int(number)]
    ratio = hybrid.SHAPES[np.abs(hybrid.SHAPES[:, 0] - ratio).argmin(), 0]  # to the last digit as in the table
    one = lambda more: hybrid.solve(program, n, k, [x], Path(out) / f"first_{more}.txt", [(ratio, 1.0)], more=more, threads=1)
    with ThreadPoolExecutor(3) as pool:
        got = list(pool.map(one, (0, 4, 8)))
    head = f"first {x:.2f}, {ratio:.2f} : 1, {n:.2f}"
    odd = [q[3]["reciprocity"][0] for q in got]
    say(out, f"{head}: reciprocity by the rule", odd[0], 3e-6)
    say(out, f"{head}: the most with 4 and 8 waves more", max(odd[1:]), max(odd[0], 1e-9), " ".join(f"{v:.1e}" for v in odd))
    for q in got[1:]:
        say(out, f"{head}: extinction, scattering, more waves", max(abs(q[i][0] / got[0][i][0] - 1) for i in (1, 2)), 1e-5)


def order(program, number, out):
    n, k = ORDER[int(number)]
    shapes = range(len(hybrid.SHAPES))

    def one(job):
        shape, more, density = job
        return hybrid.solve(program, n, k, SIZES, Path(out) / f"{shape}_{more}.txt", [(hybrid.SHAPES[shape, 0], 1.0)], more=more, density=density, inside=k > 0, threads=1)

    with ThreadPoolExecutor(os.cpu_count()) as pool:
        usual, finer = (list(pool.map(one, [(s, *how) for s in shapes])) for how in ((0, 1.1), (2, 1.65)))
    head = f"order {n:.2f} + {k:g}i"
    ext, sca, m = ([np.array([one[at] for one in run]) for run in (usual, finer)] for at in (1, 2, 4))  # [shape, size, ...]
    change = [np.abs(b / a - 1) for a, b in (ext, sca)]
    odd = np.abs(m[1] - m[0]) / m[0][:, :, :1]
    mixed = [np.einsum("s,sxea->xea", hybrid.SHAPES[:, 1], q) for q in m]
    both = np.abs(mixed[1] - mixed[0]) / mixed[0][:, :1]
    at = np.unravel_index(odd.argmax(), odd.shape)
    say(out, f"{head}: extinction, scattering", max(c.max() for c in change), 1e-4)
    say(out, f"{head}: any element, direction, shape, over P11", odd.max(), 1e-2, f"{ELEMENTS[at[2]]} at {spheroids.ANGLES[at[3]]:g} deg, x {SIZES[at[1]]:.0f}, shape {hybrid.SHAPES[at[0], 0]:.2f}")
    say(out, f"{head}: the same in the mixture of the shapes", both.max(), 1e-3)
    np.save(Path(out) / "mixture.npy", mixed[0])
    print("  by size: single", " ".join(f"{v:.0e}" for v in odd.max((0, 2, 3))), " mixture", " ".join(f"{v:.0e}" for v in both.max((1, 2))))
    if k:
        say(out, f"{head}: absorbed, by the field inside, over extinction", max(one[3]["energy"].max() for one in usual), 1e-4)


def fortran(folder, work, **settings):
    """The public program built in a folder of its own. Settings replace the lines of its input data; without them it is as published."""
    work.mkdir(parents=True, exist_ok=True)
    text = (folder / "tmd.lp.f").read_text(encoding="latin1")
    start = text.index("C   New release")  # before it stands a sample of what it prints
    sample, text = text[:start], text[start:]
    if settings:
        lines = {"RAT=0.5 D0": "RAT=1D0", "NDISTR=3": "NDISTR=4", "AXMAX=1D0": "AXMAX={x}", "NPNAX=2": "NPNAX=1", "NKMAX=5": "NKMAX=-1", "EPS=2D0": "EPS={eps}", "LAM=0.5D0": "LAM=6.283185307179586D0"}
        lines |= {"MRR=1.53 d0": "MRR={n}", "MRI=0.008D0": "MRI={k}", "DDELT=0.001D0": "DDELT=1D-5", "NPNA=19": "NPNA=181", "NDGS=2": "NDGS=4", "R1=0.89031D0*AXI": "R1=0.9999999D0*AXI", "R2=1.56538D0*AXI": "R2=1.0000001D0*AXI"}
        lines |= {"1004 FORMAT(' ',F6.2,6F11.4)": "1004 FORMAT(' ',F6.2,6E17.9)"}
        for old, new in lines.items():
            text, count = re.subn(rf"(?m)^( +){re.escape(old)} *$", lambda m: m[1] + new.format(**{a: f"{float(v)!r}D0" for a, v in settings.items()}), text)
            assert count == 1, (old, count)
    (work / "main.f").write_text(text, encoding="latin1")
    for f in ("lpd.f", "tmd.par.f"):
        (work / f).write_bytes((folder / f).read_bytes())
    subprocess.run(["gfortran", "-O2", "-std=legacy", "-w", "main.f", "lpd.f", "-o", "run"], cwd=work, check=True)
    subprocess.run(["./run"], cwd=work, check=True)
    return sample, (work / "test").read_text()


def printed(text):
    """(cross-sections of extinction and scattering, [angle, 1 + six elements]) of every particle in a print."""
    number = lambda s: float(s.replace("D", "E"))
    cross = [(number(a), number(b)) for a, b in re.findall(r"CEXT= *(\S+) +CSCA= *(\S+)", text)]
    tables = [np.array([line.split() for line in part[: part.index("\n\n") if "\n\n" in part else None].splitlines()], float) for part in text.replace(" \n", "\n").split("F34\n")[1:]]
    return list(zip(cross, tables, strict=True))


def nasa(program, folder, out):
    folder, out = Path(folder).resolve(), Path(out)
    sample, own = fortran(folder, out / "published")
    pairs = list(zip(printed(sample), printed(own), strict=True))
    print("the published sample again, largest difference of a printed element:", max(np.abs(a[1] - b[1]).max() for a, b in pairs), flush=True)

    def both(i, x, ratio, n, k):
        _, text = fortran(folder, out / f"particle{i}", x=x, eps=1 / ratio, n=n, k=k)
        [((e, s), q)] = printed(text)
        assert np.allclose(q[:, 0], DEGREES)
        volume = 4 / 3 * np.pi * x**3
        _, ext, sca, checks, m = hybrid.solve(program, n, k, [x], out / f"ours{i}.txt", [(ratio, 1.0)], DEGREES)
        return (e / volume / ext[0] - 1, s / volume / sca[0] - 1), q[:, [1, 5, 2, 3, 6, 4]].T, m[0] / sca[0], checks

    # the signs of P12 and P34 are a matter of custom: taken from a sphere, then held
    _, theirs, ours, _ = both("sphere", 5.0, 1 / 1.000001, 1.5, 0.01)
    sign = np.sign((theirs * ours).sum(1))
    print("signs of the elements on a sphere:", dict(zip(ELEMENTS, sign)), " worst element there", f"{np.abs(theirs * sign[:, None] - ours).max(0).__truediv__(ours[0]).max():.1e}")
    for i, (x, ratio, n, k) in enumerate(PUBLIC):
        cross, theirs, ours, checks = both(i, float(x), ratio, n, k)
        odd = np.abs(theirs * sign[:, None] - ours) / ours[0]
        at = np.unravel_index(odd.argmax(), odd.shape)
        head = f"public program, x {x}, {ratio:.2f} : 1, {n} + {k}i"
        say(out, f"{head}: extinction, scattering", np.abs(cross).max(), 1e-3)
        say(out, f"{head}: any element", odd.max(), 5e-3, f"{ELEMENTS[at[0]]} at {at[1]} deg")


def dipoles(program, adda, out):
    adda, out = Path(adda).resolve(), Path(out)

    def one(i, x, ratio, n, k):
        work = out / f"dipoles{i}"
        work.mkdir(parents=True, exist_ok=True)
        part = "{}:\nmin={}\nmax={}\nJmin={}\nJmax={}\neps={}\nequiv={}\nperiodic={}\n"  # turns; the axis over half a sphere, 33 values
        turns = (("alpha", 0, 360, 2, 6, 0, "true", "true"), ("beta", 0, 90, 5, 5, 0, "false", "false"), ("gamma", 0, 0, 1, 1, 0, "true", "true"))
        (work / "turns.dat").write_text("".join(part.format(*t) for t in turns))
        ask = [adda, "-shape", "ellipsoid", 1, ratio, "-eq_rad", x, "-m", n, k, "-dpl", 30, "-ntheta", 180, "-orient", "avg", "turns.dat", "-dir", "run"]
        with open(work / "print.txt", "w") as log:
            subprocess.run([str(a) for a in ask], cwd=work, check=True, stdout=log)
        cross = {a: float(b) for a, b in re.findall(r"(\w+)\s*=\s*(\S+)", (work / "run" / "CrossSec").read_text())}
        rows = [line.split() for line in (work / "run" / "mueller").read_text().splitlines()[1:]]
        return cross, np.array(rows, float)

    with ThreadPoolExecutor(2) as pool:
        got = list(pool.map(lambda job: one(*job), [(i, *p) for i, p in enumerate(DIPOLES)]))
    for (x, ratio, n, k), (cross, q) in zip(DIPOLES, got):
        assert np.allclose(q[:, 0], DEGREES)
        volume = 4 / 3 * np.pi * x**3
        _, ext, sca, _, m = hybrid.solve(program, n, k, [x], out / f"ours_{ratio}.txt", [(ratio, 1.0)], DEGREES)
        area = cross["Cext"] - cross["Cabs"]
        off = np.log(4 * np.pi * q[:, 1] / area / (m[0, 0] / sca[0]))
        rings = ring(DEGREES, off)
        head = f"dipoles, x {x}, {ratio:g} : 1, {n} + {k}i"
        say(out, f"{head}: extinction, scattering", max(abs(cross["Cext"] / volume / ext[0] - 1), abs(area / volume / sca[0] - 1)), 1e-2)
        say(out, f"{head}: P11 in every ring", np.abs(rings).max(), 3e-2, "by ring, %: " + " ".join(f"{100 * r:+.2f}" for r in rings))


def beyond(program, number, out):
    n, k = JOINT[int(number)]
    for name, sizes, shapes in (("all", hybrid.LARGER[:1], hybrid.SHAPES), ("compact", hybrid.LARGER[1:4], COMPACT), ("below", hybrid.X[-8:], COMPACT)):
        got = hybrid.solve(program, n, k, sizes, Path(out) / f"beyond_{name}.txt", shapes)
        sound(out, f"exact {n:.2f} + {k:g}i, {name}, x {sizes[0]:.0f} ... {sizes[-1]:.0f}", got[3])


def between(program, number, out):
    n, k = HALF[int(number)]
    got = hybrid.solve(program, n, k, hybrid.X, Path(out) / "between.txt")
    sound(out, f"exact {n:.2f} + {k:g}i, between the nodes", got[3])


def days(table, folder):
    """What every size of the table counts for on the days that the gate of 7.1 takes: {band: [day, size]}."""
    import aeronet
    import truth

    out = {b: [] for b in BANDS}
    for site in aeronet.AIR:
        rows = aeronet.full(folder, site)
        for t in aeronet.candidates(folder, site)[:40]:
            for b in BANDS:
                out[b].append(table.sizes(b / 1000, truth.TRIANGLES, truth.sizes(rows[t])))
    return {b: np.array(v) for b, v in out.items()}


def verdict(folder, path, aeronet_folder):
    import truth

    folder, t = Path(folder), truth.Spheroids(path)
    made = np.load(path)
    angles, first = t.angles, int(made["exact"])
    out = folder / "verdict"
    (out / "verdict.txt").unlink(missing_ok=True)
    for c, gate in hybrid.GATES.items():
        q = made[c][:, :1] if c == "energy" else made[c]
        say(out, f"every particle of the table: {c}", q.max(), gate)
    say(out, "every mixture: straight on and back, off symmetry over P11", max(hybrid.straight(m[:first]) for row in t.matrix for m in row), 1e-4)
    for f in sorted(folder.glob("*/verdict.txt")):
        if f.parent != out:
            for line in f.read_text(encoding="utf8").splitlines():
                print(line)
                with open(out / "verdict.txt", "a", encoding="utf8") as whole:
                    whole.write(line + "\n")
    for i, (n, k) in enumerate(ORDER):  # the table was made by the program that is checked here
        q = t.matrix[np.abs(t.real - n).argmin(), np.abs(t.imag - k).argmin()][np.isin(np.round(made["x"], 6), SIZES)]
        say(out, f"table against the checked program, {n:.2f} + {k:g}i", (np.abs(q - np.load(folder / f"order-{i}" / "mixture.npy")) / q[:, :1]).max(), 1e-6)
    weight = days(t, aeronet_folder)
    print(len(weight[440]), "days")

    for i, (n, k) in enumerate(JOINT):
        a, b = (int(np.abs(grid - v).argmin()) for grid, v in ((t.real, n), (t.imag, k)))
        assert np.allclose((t.real[a], t.imag[b]), (n, k))
        whole, compact, below = (hybrid.read(folder / f"beyond-{i}" / f"beyond_{name}.txt") for name in ("all", "compact", "below"))
        part = hybrid.tail(below[0], below[1], below[2], below[4], hybrid.LARGER[1:4], COMPACT)
        ours = [np.concatenate([own[a, b, first : first + 1], tail]) for own, tail in zip((t.ext, t.sca, t.matrix), part)]
        exact = [np.concatenate([whole[at], compact[at]]) for at in (1, 2, 4)]
        off = ours[2][:, 0] / exact[2][:, 0] - 1  # [size, angle]
        rings = ring(angles, np.log1p(off))
        head = f"tail {n:.2f} + {k:g}i"
        say(out, f"{head}: extinction", np.abs(ours[0] / exact[0] - 1).max(), 1e-2)
        say(out, f"{head}: scattering", np.abs(ours[1] / exact[1] - 1).max(), 2e-2)
        say(out, f"{head}: P11 in every ring", np.abs(rings).max(), 0.1)
        for x, r, o in zip(hybrid.LARGER, rings, off):
            print(f"    x {x:.1f} by ring, %:", " ".join(f"{100 * v:+6.1f}" for v in r), f"  largest in a direction {100 * np.abs(o).max():.0f} % at {angles[np.abs(o).argmax()]:g} deg")
        worst = np.abs(off).max(0)
        light = t.matrix[a, b, :, 0]
        share = np.array([w[:, first:] @ light[first:] / (w @ light) for w in weight.values()])  # [band, day, angle]
        made_of = share * worst
        at = np.unravel_index(made_of.argmax(), made_of.shape)
        say(out, f"{head}: DECIDES: share of the light x error, any direction", made_of.max(), 1e-2, f"{BANDS[at[0]]} nm, {angles[at[2]]:g} deg: {100 * share[at]:.1f} % of the light, {100 * worst[at[2]]:.0f} % off")

    for i, (n, k) in enumerate(HALF):
        x, ext, sca, _, m = hybrid.read(folder / f"between-{i}" / "between.txt")
        more = hybrid.tail(x, ext, sca, m)
        exact = [np.concatenate(v) for v in zip((ext, sca, m), more)]
        ours = [sum(w * own[a, b] for a, b, w in t.nodes(complex(n, -k))) for own in (t.ext, t.sca, t.matrix)]
        light, near = (np.array([np.tensordot(w, q[2], 1) for w in weight.values()]) for q in (exact, ours))  # [band, day, element, angle]
        off = near[:, :, 0] / light[:, :, 0] - 1
        rest = np.abs(near - light) / light[:, :, :1]
        head = f"between the nodes {n:.2f} + {k:g}i"
        say(out, f"{head}: P11 in every ring", np.abs(ring(angles, np.log1p(off))).max(), 5e-3)
        say(out, f"{head}: P11 in any direction", np.abs(off).max(), 2e-2, f"at {angles[np.abs(off).max((0, 1)).argmax()]:g} deg; any other element over P11 {rest.max():.1e}")
    lines = (out / "verdict.txt").read_text(encoding="utf8").splitlines()
    bad = [line for line in lines if "  ok " not in line]
    print(f"\n{len(lines)} checks, {len(bad)} not passed", *bad, sep="\n")


if __name__ == "__main__":
    dict(first=first, order=order, nasa=nasa, dipoles=dipoles, beyond=beyond, between=between, verdict=verdict)[sys.argv[1]](*sys.argv[2:])
