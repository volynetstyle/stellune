"""K2, the table against the solver: K2.md.

before the freeze, on what is known already:
       k2.py share <table.npz> <aeronet folder> <days.npz>     what every size of a table counts for on the 600 training days, once
       k2.py compact <hands> <out.npz>                         the mixture of the compact shapes alone, from the particles of K1's table
       k2.py formula <table> <compact> <days> <folder> <out>   the formula of the tail on the spent references (folder/*beyond-0 ... 3), and x_e
the run, in CI:
       k2.py list                                              what is to be solved, and what it costs; nothing is computed
       k2.py low <solver> <number> <of> <out>                  up to x = 40, whole mixtures
       k2.py hands <solver> <number> <of> <out>                above it and the solver's control, particle by particle
       k2.py digits <solver> <out>                             the arithmetic of 224 digits against exact fractions
       k2.py same <accepted> <new> <number> <of> <out>         K1's control particles by the rule, byte for byte
       k2.py nasa <solver> <folder> <out>                      Mishchenko's public program at x = 60
then:
       k2.py table <folder> <table.npz>
       k2.py verdict <folder> <table.npz> <aeronet folder>
"""

import hashlib
import importlib.util
import json
import os
import re
import struct
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import far
import hybrid
import k1
import kernel
import spheroids
from hybrid import CHECKS, SHAPES
from kernel import BANDS, JOINT, say

ANGLES = spheroids.ANGLES
MIDDLE = (ANGLES[1:] + ANGLES[:-1]) / 2
FINE = np.sort(np.concatenate([ANGLES, MIDDLE]))
LIMITS = 60, 73, 81, 89  # where the tail may begin
LAST = 8  # exact sizes that the formula is made from: a factor of two

# amendment 1. The table: 15 x 13 indices up to 40, the old 56 above it
steps = lambda a: np.round(0.2 * np.exp(np.asarray(a)), 6)
halfway = lambda q: np.round(((np.sqrt(q[1:]) + np.sqrt(q[:-1])) / 2) ** 2, 6)
REAL = np.round(np.arange(1.32, 1.601, 0.02), 2)
IMAG = np.sort(np.concatenate([hybrid.IMAG, halfway(hybrid.IMAG)]))
LOW, HIGH, TAIL = steps(0.05 * np.arange(107)), steps(0.1 * np.arange(54, 62)), steps(0.1 * np.arange(62, 72))
X = np.concatenate([LOW, HIGH, TAIL])
EXACT = LOW.size + HIGH.size
assert np.isin(hybrid.X, LOW).all() and np.isin(hybrid.REAL, REAL).all() and np.isin(hybrid.IMAG, IMAG).all()
BETWEEN = steps(0.05 * (np.arange(106) + 0.5)), steps(0.1 * (np.arange(53, 61) + 0.5)), steps(0.1 * (np.arange(61, 71) + 0.5))
WHOLE, COMPACT = steps([6.2]), steps([6.3, 6.4, 6.5])  # references of the tail: for all shapes, and for those up to 2.2 : 1
CELLS = (1.49, 0.0024), (1.51, 0.0024), (1.51, 0.068713)
PLACES = *kernel.HALF, *CELLS
ENDS = *JOINT, (1.32, 0.0), (1.40, 0.008)
SMALL = np.flatnonzero(np.isin(SHAPES[:, 0], kernel.COMPACT[:, 0]))

RUNS = "rule", "digits", "waves +2", "points x1.5"
SIXTIES = 96.0  # digits lost from which 160 are taken, with 80 in the elimination
MINUTES = 240  # for one run of one particle
LIST = "986ea65140b1a49500b539b5bb0875f6782fb83a0fe4fa6eecdac2711557a7c6"  # SHA-256 of all runs above x = 40, amendment 2
START = time.perf_counter()


def index(n, k):
    return f"{n:g}+{k:g}i"


def site(job):
    """What the training days of one site take of every grid of sizes: [grid][band, day, size]; and their indices at 440 nm."""
    import aeronet
    import truth

    grids, folder, name = job
    rows, taken = aeronet.full(folder, name), aeronet.candidates(folder, name)[:40]
    of = lambda x, b, t: truth.Spheroids.sizes(SimpleNamespace(lnx=np.log(x)), b / 1000, truth.TRIANGLES, truth.sizes(rows[t]))
    return [np.array([[of(x, b, t) for t in taken] for b in BANDS]) for x in grids], [[rows[t][f"Refractive_Index-{q}_Part[440nm]"] for q in ("Real", "Imaginary")] for t in taken]


def weights(grids, folder):
    import aeronet

    with ProcessPoolExecutor(8) as pool:
        got = list(pool.map(site, [(grids, folder, s) for s in aeronet.AIR]))
    return [np.concatenate([g[0][i] for g in got], 1) for i in range(len(grids))], np.concatenate([g[1] for g in got])


# before the freeze --------------------------------------------------------------------------------------------------------------------


def share(path, folder, out):
    """[band, day, size of the table], as kernel.days has it, and the index of every day at 440 nm."""
    x = np.load(path)["x"]
    [weight], at = weights([x], folder)
    np.savez(out, weight=weight, index=at, x=x)
    print(len(at), "days")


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


# what is to be solved -----------------------------------------------------------------------------------------------------------------


def cells(q):
    """The middles of three cells of the finer grid that the training days use at 440 nm, from the indices q of all days."""
    at = [np.clip(np.searchsorted(g, v, "right") - 1, 0, g.size - 2) for g, v in ((REAL, q[:, 0]), (np.sqrt(IMAG), np.sqrt(q[:, 1])))]
    middles = {(round(float(REAL[a] + REAL[a + 1]) / 2, 4), float(halfway(IMAG[b : b + 2])[0])) for a, b in zip(*at)}
    return sorted(middles, key=lambda q: hashlib.sha256(f"K2|cell|{q[0]:g}|{q[1]:g}".encode()).hexdigest())[:3]


def ends():
    """The indices of the tail's references: four of amendment 7 and two drawn from the other 52."""
    rest = [(float(n), float(k)) for n in hybrid.REAL for k in hybrid.IMAG if (n, k) not in JOINT]
    return *JOINT, *sorted(rest, key=lambda q: hashlib.sha256(f"K2|tail|{q[0]:g}|{q[1]:g}".encode()).hexdigest())[:2]


def drawn(number):
    """One of the sixty."""
    for attempt in range(1000):
        b = hashlib.sha256(f"K2|{number}|{attempt}".encode()).digest()
        u = [int.from_bytes(b[i : i + 6], "big") / 2**48 for i in range(0, 30, 6)]
        between = lambda lo, hi, v: lo * (hi / lo) ** v
        slim, x = between(1.05, 3.0, u[2]), between(40.0, 1.5 * HIGH[-1], u[3])
        if x > WHOLE[0] and slim > 2.21:
            continue
        k = 0.0 if u[1] < 0.25 else between(1e-4, 0.08, (u[1] - 0.25) / 0.75)
        return round(1.32 + 0.28 * u[0], 4), float(f"{k:.3g}"), round(slim if u[4] < 0.5 else 1 / slim, 4), round(x, 4)


def particles():
    """Above x = 40: {(n, k, ratio, x): what it is for}. And the seventy of the control."""
    of = {}

    def add(what, indices, sizes, shapes=range(len(SHAPES))):
        for n, k in indices:
            for s in shapes:
                for x in sizes:
                    of.setdefault((float(n), float(k), float(SHAPES[s, 0]), float(x)), []).append(what)

    add("table", [(n, k) for n in hybrid.REAL for k in hybrid.IMAG], HIGH)
    add("places", PLACES, HIGH)
    add("half the step", JOINT, BETWEEN[1])
    add("beyond", ENDS, WHOLE)
    add("beyond", ENDS, COMPACT, SMALL)
    most = {}
    for n, k, ratio, x in of:
        most[n, ratio, x] = min(k, most.get((n, ratio, x), 1.0))
    ten = sorted(most, key=lambda q: -k1.lost(*q))[:10]
    return of, [drawn(i) for i in range(60)], [(n, most[n, ratio, x], ratio, x) for n, ratio, x in ten]


def jobs():
    of, sixty, ten = particles()
    out = [(p, "rule") for p in of]
    out += [(p, "rule") for p in (*sixty, *ten) if p not in of]
    out += [(p, r) for p in (*sixty, *ten) for r in RUNS[1:]]
    assert hashlib.sha256(json.dumps(sorted(out)).encode()).hexdigest() == LIST
    return out


def cost(p, run="rule"):
    """Seconds of a thread, from the probe of 24 December 2026 (INFRA.md): N the waves, by the digits that are taken."""
    n, _, ratio, x = p
    w, gone = k1.waves(n, ratio, x), k1.lost(n, ratio, x)
    level = int(np.searchsorted([28, 45, 64, SIXTIES], gone, "right"))
    if run == "digits":
        level = 5 if gone >= SIXTIES else 4
    return COST[level] * w**POWER * (1.5 if run == "points x1.5" else 1)


COST, POWER = (3.0e-7, 4.9e-7, 7.5e-7, 1.25e-6, 2.9e-6, 5.7e-6), 3.4


def dealt(number, of):
    """Dealt by cost, the dearest first, each to the hand that has the least; the same on every machine."""
    each = sorted(jobs(), key=lambda j: (-cost(*j), j))
    load, held = np.zeros(of), [[] for _ in range(of)]
    for job in each:
        h = int(load.argmin())
        load[h] += cost(*job) + 0.2
        held[h].append(job)
    return held[number], load


def listed():
    of, sixty, ten = particles()
    assert ends() == ENDS
    count = {}
    for what in of.values():
        for w in what:
            count[w] = count.get(w, 0) + 1
    print("above x = 40:", count, "together", len(of))
    print("sixty: lost", " ".join(f"{v:.0f}" for v in sorted(k1.lost(n, r, x) for n, _, r, x in sixty)))
    print("ten:", *(f"  {index(n, k)} {r:.3f} : 1, x {x:.1f}, {k1.lost(n, r, x):.0f} lost" for n, k, r, x in ten), sep="\n")
    by = {r: sum(cost(*j) for j in jobs() if j[1] == r) / 3600 for r in RUNS}
    print("hours of a thread:", {r: round(v, 1) for r, v in by.items()}, "together", round(sum(by.values()), 1), "; the dearest run", round(max(cost(*j) for j in jobs()) / 60), "min")
    print(f"up to x = 40: {len(low_tasks())} mixtures")
    print("SHA-256 of the list", LIST)


# the runs in CI -----------------------------------------------------------------------------------------------------------------------


def low_tasks():
    """(name, n, k, sizes, angles)"""
    out = [("table", n, k, LOW, FINE if (n, k) in JOINT else ANGLES) for n in REAL.tolist() for k in IMAG.tolist()]
    out += [("half the step", n, k, BETWEEN[0], ANGLES) for n, k in JOINT] + [("places", n, k, LOW, ANGLES) for n, k in PLACES]
    return out


def low(program, number, of, out):
    out = Path(out)
    for what, n, k, sizes, angles in low_tasks()[int(number) :: int(of)]:
        x, ext, sca, checks, m = hybrid.solve(program, n, k, sizes, out / "work" / "one.txt", angles=angles)
        assert np.allclose(x, sizes)
        np.savez_compressed(out / f"low {what} {index(n, k)}.npz", ext=ext, sca=sca, matrix=m, **checks)
        print(what, index(n, k), f"at {time.perf_counter() - START:.0f} s", flush=True)


def one(program, p, run, work):
    """A particle by the rule, or with one thing changed: more digits as in K1's control; more waves, the points as they are; more points."""
    n, k, ratio, x = p
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    shape, look, out = work / "shape.txt", work / "angles.txt", work / "out.txt"
    angles = FINE if run == "rule" and (n, k) in JOINT and x in HIGH else ANGLES
    shape.write_text(f"{ratio!r} 1.0\n")
    look.write_text("\n".join(repr(float(v)) for v in angles))
    out.unlink(missing_ok=True)
    w, gone, more, density = k1.waves(n, ratio, x), k1.lost(n, ratio, x), 0, 1.1
    if run == "waves +2":
        more, density = 2, (int(w * 1.1) + 0.5) / (w + 2)
    if run == "points x1.5":
        density = 1.65
    ask = [program, repr(n), repr(k), shape, repr(x), look, out, 1, more, repr(density)]
    if run == "digits":  # the highest level there is above the rule's own, everywhere
        ask += [0, 0, 0, 20 + 0.36 * gone + k1.SPARE, 0, 0, 0, k1.LOSS] + ([0] if gone >= SIXTIES else [])
    else:
        ask += [k1.SWITCH["pairs"], 0, k1.SWITCH["fours"], 0, k1.SWITCH["long"], SIXTIES]
    start = time.perf_counter()
    said = subprocess.run([str(v) for v in ask], check=True, capture_output=True, text=True, timeout=60 * MINUTES).stderr
    took = time.perf_counter() - start
    seen = {a: int(b) for a, b in re.findall(r"(waves|points|of|short) (\d+)", said)}
    asked = dict(waves=w + more, points=int(w * (1.65 if run == "points x1.5" else 1.1)) + 10)
    levels = [k1.SWITCH["pairs"], k1.SWITCH["fours"], SIXTIES]
    asked["of"] = (224 if gone >= SIXTIES else 160) if run == "digits" else [32, 64, 96, 160][int(np.searchsorted(levels, (w + more) * abs(np.log10(ratio)), "right"))]
    if any(seen[a] != b for a, b in asked.items()):
        raise ValueError(f"asked {asked}, done {seen}")
    _, ext, sca, checks, m = hybrid.read(out)
    if not (m[0, 0] > 0).all():
        raise ValueError("no light in a direction")
    m = m[0]
    middle = np.full((6, MIDDLE.size), np.nan)
    if angles is FINE:
        middle, m = m[:, 1::2], m[:, ::2]
    return np.array([ext[0], sca[0], *(checks[c][0] for c in CHECKS), took, seen["short"]]), m, middle


def hands(program, number, of, out):
    """Four hands of a machine. What fails or takes too long leaves its place empty, with the reason, and the others go on."""
    number, of, out = int(number), int(of), Path(out)
    out.mkdir(parents=True, exist_ok=True)

    def hand(h):
        got, why = [], []
        for i, (p, run) in enumerate(dealt(h, of * 4)[0]):
            try:
                got.append(((p, run), one(program, p, run, out / f"work{h}")))
            except Exception as e:
                why.append(f"{p} {run}: {type(e).__name__} {str(e)[-300:]}")
        return got, why

    with ThreadPoolExecutor(4) as pool:
        got, why = (sum(v, []) for v in zip(*pool.map(hand, range(4 * number, 4 * number + 4))))
    fine = [i for i, (_, (_, _, middle)) in enumerate(got) if np.isfinite(middle).all()]
    np.savez_compressed(out / f"hands{number}.npz", particle=[p for (p, _), _ in got], run=[r for (_, r), _ in got], sums=[q[0] for _, q in got], matrix=[q[1] for _, q in got], fine=np.array(fine, int), middle=[got[i][1][2] for i in fine], why=np.array(why, str))
    took = np.array([q[0][5] for _, q in got])
    guess = np.array([cost(p, r) for (p, r), _ in got])
    print(len(got), "runs;", len(why), "without a result", *why, sep="\n")
    print(f"{took.sum() / 3600:.2f} hours of a thread, {guess.sum() / 3600:.2f} by the estimate")


GATES = dict(sevens=1e-104, fourteens=1e-212)  # of the arithmetic: some digits short of 16 a double, as in K1
LIMBS = dict(sevens=7, fourteens=14)


def digits(program, out, count="4000"):
    exact = lambda words: sum((Fraction(struct.unpack(">d", bytes.fromhex(q))[0]) for q in words), Fraction(0))
    text = subprocess.run([program, "trial14", count], check=True, capture_output=True, text=True).stdout
    worst, short = {}, 0

    def note(key, off):
        worst[key] = max(worst.get(key, Fraction(0)), off)

    for line in text.splitlines():
        level, what, *w = line.split()
        if level == "products":
            parts, points, keep, bad = int(what), int(w[0]), int(w[1]), int(w[2])
            at = 3 + 2 * points * 16 * parts
            v, r = [exact(w[i : i + parts]) for i in range(3, at, parts)], w[at:]
            a, b, short = v[: 8 * points], v[8 * points :], short + bad
            assert len(r) == 48 * 7, line[:40]
            for i in range(4):
                for j in range(12):
                    whole = sum(a[(q * points + g) * 4 + i] * b[(q * points + g) * 12 + j] for q in range(2) for g in range(points))
                    note("products of 14 doubles, over what is asked", abs(exact(r[(i * 12 + j) * 7 :][:7]) - whole) * 2**keep / abs(whole))
        else:
            n = LIMBS[level]
            a, b, r = (exact(w[i : i + n]) for i in range(0, len(w), n))
            off = dict(sum=lambda: abs(a + b - r) / max(abs(a), abs(b)), product=lambda: abs(a * b - r) / abs(a * b), inverse=lambda: abs(a * r - 1), root=lambda: abs(r * r - a * a) / (a * a))
            note(f"{level}, {what}", off[what]())
    assert len(worst) == 7, sorted(worst)
    for key, v in worst.items():
        say(out, f"arithmetic: {key}", float(v) if v > Fraction(1, 10**300) else 0.0, 8 if "products" in key else GATES[key.split(",")[0]])
    say(out, "arithmetic: products that ended without their digits", short, 0)


def same(accepted, new, number, of, out):
    """By the rule the new level is never taken: the files of both programs must be the same to the last byte."""
    which, out = k1.particles(), Path(out)
    mine = k1.share(which, int(number), int(of))

    def both(i):
        files = []
        for name, program in (("accepted", accepted), ("new", new)):
            k1.solve(program, which[i], out / f"work{i}-{name}")
            files.append((out / f"work{i}-{name}" / "out.txt").read_bytes())
        return files[0] == files[1]

    with ThreadPoolExecutor(os.cpu_count()) as pool:
        alike = list(pool.map(both, mine))
    (out / f"same{number}.json").write_text(json.dumps([mine, [bool(v) for v in alike]]))
    print(len(mine), "particles,", sum(alike), "the same to the last byte")


def nasa(program, folder, out):
    """At this size the public program needs longer arrays than it is given out with; nothing else in it is changed."""
    longer = Path(out) / "source"
    longer.mkdir(parents=True, exist_ok=True)
    for f in ("tmd.lp.f", "lpd.f", "tmd.par.f"):
        text = (Path(folder) / f).read_text(encoding="latin1")
        for old, new in (("NPNG1=300", "NPNG1=500"), ("NPN4=80", "NPN4=100")) if f == "tmd.par.f" else ():
            assert text.count(old) == 1, old
            text = text.replace(old, new)
        (longer / f).write_text(text, encoding="latin1")
    kernel.PUBLIC = (60, 1.2, 1.52, 0.003), (60, 1 / 1.2, 1.52, 0.003)
    kernel.nasa(program, longer, out)


# table and verdict --------------------------------------------------------------------------------------------------------------------


def gathered(folder):
    """{(particle, run): (sums, elements, elements between the angles)}, and why what is missing has no result. Nothing may come twice."""
    got, why = {}, []
    for f in sorted(Path(folder).glob("**/hands*.npz")):
        d = dict(np.load(f))
        between = dict(zip(d["fine"].tolist(), d["middle"]))
        why += d["why"].tolist()
        for i, (p, run) in enumerate(zip(d["particle"].tolist(), d["run"].tolist())):
            assert (tuple(p), run) not in got, (p, run)
            got[tuple(p), run] = d["sums"][i], d["matrix"][i], between.get(i)
    return got, why


def lows(folder):
    """{(what, n, k): the solver's answer for the mixture up to x = 40}, None where there is none."""
    files = {}
    for f in sorted(Path(folder).glob("**/low *.npz")):
        assert f.stem not in files, f
        files[f.stem] = f
    return {(what, n, k): dict(np.load(files[name])) if (name := f"low {what} {index(n, k)}") in files else None for what, n, k, *_ in low_tasks()}


def complete(folder):
    (got, why), low = gathered(folder), lows(folder)
    wanted = jobs()
    empty = [f"{p} {run}" for p, run in wanted if (p, run) not in got] + [f"up to x = 40: {key}" for key, v in low.items() if v is None]
    print(f"{len(wanted)} runs above x = 40, {len(low)} mixtures up to it; {len(empty)} without a result", *empty[:50], *why[:50], sep="\n    ")
    return got, low, empty


def mixed(got, n, k, sizes, shapes=range(len(SHAPES)), at=1):
    """Shapes together at one index, from their particles, as the solver mixes them: extinction, scattering, elements [size, ...]. at = 2:
    the elements between the angles."""
    ratio, share = SHAPES[list(shapes)].T
    rows = [[got[(n, k, float(r), float(x)), "rule"] for r in ratio] for x in sizes]
    ext, sca, m = (np.array([[pick(q) for q in row] for row in rows]) for pick in (lambda q: q[0][0], lambda q: q[0][1], lambda q: q[at]))
    share = share / share.sum()
    return ext @ share, sca @ share, np.einsum("s,xsea->xea", share, m)


def solved(got, n, shapes=range(len(SHAPES))):
    """Exact sizes above 40 at all the old imaginary indices: [index, size, ...]."""
    return [np.array(v) for v in zip(*(mixed(got, float(n), float(k), HIGH, shapes) for k in hybrid.IMAG))]


def finer(job):
    n, exact = job
    return far.finer(HIGH, *exact, n, hybrid.IMAG, TAIL, IMAG, SHAPES)


def table(folder, path):
    from truth import four

    got, low, empty = complete(folder)
    if empty:
        sys.exit("not complete")
    shape = REAL.size, IMAG.size, X.size
    ext, sca, matrix = np.zeros(shape), np.zeros(shape), np.zeros((*shape, 6, ANGLES.size))
    for i, n in enumerate(REAL.tolist()):
        for j, k in enumerate(IMAG.tolist()):
            d = low["table", n, k]
            m = d["matrix"][..., ::2] if d["matrix"].shape[-1] == FINE.size else d["matrix"]
            ext[i, j, : LOW.size], sca[i, j, : LOW.size], matrix[i, j, : LOW.size] = d["ext"], d["sca"], m
    with ProcessPoolExecutor(4) as pool:
        high = list(pool.map(finer, [(n, solved(got, n)) for n in hybrid.REAL]))
    for i, n in enumerate(REAL):
        for b, w in four(hybrid.REAL, n):
            for q, v in zip((ext, sca, matrix), high[b]):
                q[i, :, LOW.size :] += w * v
    assert (matrix[:, :, :, 0] > 0).all() and (sca <= ext * 1.02).all()
    sha = lambda name: hashlib.sha256((Path(__file__).resolve().parents[1] / name).read_bytes()).hexdigest()
    np.savez(path, real=REAL, imag=IMAG, x=X, exact=EXACT, angles=ANGLES, ext=ext, sca=sca, matrix=matrix.astype(np.float32), cubic=True, solver=sha("tmatrix-fast.rs"), formula=sha("far.py"))
    print(f"{path}: {shape[0]} x {shape[1]} indices, {shape[2]} sizes, exact up to {X[EXACT - 1]:.1f}; the solver is", sha("tmatrix-fast.rs"))


def between_angles():
    """far.py once more, for the directions halfway between the angles."""
    spec = importlib.util.spec_from_file_location("far_between", far.__file__)
    module = importlib.util.module_from_spec(spec)
    spheroids.ANGLES = MIDDLE
    try:
        spec.loader.exec_module(module)
    finally:
        spheroids.ANGLES = ANGLES
    return module


def change(a, b):
    """The largest relative change of extinction and scattering; and of any element in any direction, over P11 of `a` there."""
    return np.abs(b[0][:2] / a[0][:2] - 1).max(), (np.abs(b[1] - a[1]) / a[1][0]).max()


PARTS = {"arithmetic": 8, "public program": 4}  # the lines that the small jobs have to bring


def verdict(folder, path, aeronet_folder):
    import truth

    got, low, empty = complete(folder)
    folder = Path(folder)
    out = folder / "verdict"
    parts = [line for f in sorted(folder.glob("**/verdict.txt")) if f.parent != out for line in f.read_text(encoding="utf8").splitlines()]
    empty += [f"{name}: {sum(line.startswith(name) for line in parts)} lines of {n}" for name, n in PARTS.items() if sum(line.startswith(name) for line in parts) != n]
    alike = [q for f in sorted(folder.glob("**/same*.json")) for q in zip(*json.loads(f.read_text()))]
    if sorted(i for i, _ in alike) != list(range(len(k1.particles()))):
        empty.append(f"byte for byte: {len(alike)} particles of {len(k1.particles())}")
    if empty:
        return print("\nK2: NO RESULT, not complete", *empty[:20], sep="\n    ")
    out.mkdir(parents=True, exist_ok=True)
    (out / "verdict.txt").write_text("".join(f"{line}\n" for line in parts), encoding="utf8")
    print(*parts, sep="\n")
    say(out, f"by the rule the new level is not taken: of {len(alike)} files, changed", sum(not v for _, v in alike), 0)

    # every exact particle
    of, sixty, ten = particles()
    groups = {f"x up to 40, {what}": [(k, [v[c].max() for c in CHECKS], f"n {n} k {k}") for (w, n, k), v in low.items() if w == what] for what in ("table", "half the step", "places")}
    kinds = {f"x above 40, {what}": [(p, "rule") for p in of if what in of[p]] for what in ("table", "half the step", "places", "beyond")}
    kinds["the control, all runs"] = [(p, run) for p in (*sixty, *ten) for run in RUNS]
    groups |= {name: [(p[1], got[p, run][0][2:5], f"{run}: n {p[0]} k {p[1]} ratio {p[2]:.4g} x {p[3]}") for p, run in q] for name, q in kinds.items()}
    for name, q in groups.items():
        for c, check in enumerate(CHECKS):
            seen = [(v[c], where) for k, v, where in q if check != "energy" or k == 0]
            if seen:
                say(out, f"{name}, {len(seen)}: {check}", max(seen)[0], hybrid.GATES[check], max(seen)[1])
    straight = [hybrid.straight(v["matrix"]) for v in low.values()] + [hybrid.straight(mixed(got, *at, HIGH)[2]) for at in [(float(n), float(k)) for n in hybrid.REAL for k in hybrid.IMAG] + list(PLACES)]
    say(out, "every mixture: straight on and back, off symmetry over P11", max(straight), 1e-4)

    # the solver's control: each thing changed by itself
    for name, group in (("sixty", sixty), ("the ten that lose most", ten)):
        for run in RUNS[1:]:
            digits_ = run == "digits"
            moved = np.array([change(got[p, run], got[p, "rule"]) if digits_ else change(got[p, "rule"], got[p, run]) for p in group])
            open_ = np.array([digits_ and got[p, run][0][6] > 0 for p in group])
            for i, what in enumerate(("extinction and scattering", "any element, any direction")):
                gate = list((k1.GATE if digits_ else k1.CUT).values())[i]
                text = f"control, {name}: {run}, {what}"
                if (~open_).any():
                    at = int(np.where(open_, 0, moved[:, i]).argmax())
                    say(out, text, moved[at, i], gate, "n {} k {} ratio {} x {}".format(*group[at]) + f" lost {k1.lost(group[at][0], *group[at][2:]):.0f}")
                if open_.any():
                    k1.tell(out, text, moved[open_, i].max(), gate, f"{open_.sum()} particles, the control lacks digits itself")

    # the light of the days
    t = truth.Spheroids(path)
    assert np.allclose(np.exp(t.lnx), X) and t.matrix.shape[:3] == (REAL.size, IMAG.size, X.size)
    every = np.sort(np.concatenate([X, *BETWEEN]))
    (day, half), at = weights([X, every], aeronet_folder)
    assert tuple(cells(at)) == CELLS
    print(day.shape[1], "days")

    def light(head, near, exact, angles=ANGLES):
        """[band, day, angle], ours and the exact."""
        off_ = near / exact - 1
        say(out, f"{head}: P11 in every ring", np.abs(kernel.ring(angles, np.log1p(off_))).max(), 5e-3)
        say(out, f"{head}: P11 in any direction", np.abs(off_).max(), 2e-2, f"at {angles[np.abs(off_).max((0, 1)).argmax()]:g} deg")

    old = {n: solved(got, n) for n in dict.fromkeys(n for n, _ in ENDS)}
    few = {n: solved(got, n, SMALL) for n in old}
    place = lambda n, k: (int(np.abs(REAL - n).argmin()), int(np.abs(IMAG - k).argmin()), int(np.abs(hybrid.IMAG - k).argmin()))
    for n, k in ENDS:
        a, b, c = place(n, k)
        compact_ = [v[c] for v in far.tail(HIGH, few[n][2], n, hybrid.IMAG, COMPACT, kernel.COMPACT)]
        ours = [np.concatenate([own[a, b, EXACT : EXACT + 1], v]) for own, v in zip((t.ext, t.sca, t.matrix), compact_)]
        exact = [np.concatenate(v) for v in zip(mixed(got, n, k, WHOLE), mixed(got, n, k, COMPACT, SMALL))]
        ext, sca, p11 = off(ours, exact)
        rings = kernel.ring(ANGLES, np.log1p(p11))
        head = f"tail {index(n, k)}"
        say(out, f"{head}: extinction", np.abs(ext).max(), 1e-2)
        say(out, f"{head}: scattering", np.abs(sca).max(), 2e-2)
        say(out, f"{head}: P11 in every ring", np.abs(rings).max(), 0.1)
        for x, r, o in zip((*WHOLE, *COMPACT), rings, p11):
            print(f"    x {x:.1f} by ring, %:", " ".join(f"{100 * v:+6.1f}" for v in r), f"  largest in a direction {100 * np.abs(o).max():.0f} % at {ANGLES[np.abs(o).argmax()]:g} deg")
        light_ = t.matrix[a, b, :, 0].astype(float)
        part = day[:, :, EXACT:] @ light_[EXACT:] / (day @ light_)  # [band, day, angle]
        made_of = part * np.abs(p11).max(0)
        q = np.unravel_index(made_of.argmax(), made_of.shape)
        say(out, f"{head}: DECIDES: share of the light x error, any direction", made_of.max(), 1e-2, f"{BANDS[q[0]]} nm, {ANGLES[q[2]]:g} deg: {100 * part[q]:.1f} % of the light, {100 * np.abs(p11).max(0)[q[2]]:.0f} % off")
    for n, k in PLACES:
        near = sum(w * t.matrix[a, b, :, 0].astype(float) for a, b, w in t.nodes(complex(n, -k)))
        exact = np.concatenate([low["places", n, k]["matrix"][:, 0], mixed(got, n, k, HIGH)[2][:, 0], near[EXACT:]])
        light(f"between the nodes {index(n, k)}", day @ near, day @ exact)
    order, other = np.argsort(np.concatenate([X, *BETWEEN])), between_angles()
    for n, k in JOINT:
        a, b, c = place(n, k)
        own = t.matrix[a, b, :, 0].astype(float)
        beyond = far.tail(HIGH, old[n][2], n, hybrid.IMAG, BETWEEN[2], SHAPES)[2][c]
        fine = np.concatenate([own, low["half the step", n, k]["matrix"][:, 0], mixed(got, n, k, BETWEEN[1])[2][:, 0], beyond[:, 0]])[order]
        light(f"step of size {index(n, k)}", day @ own, half @ fine)
        rest = []
        for x, p in zip(TAIL, own[EXACT:]):  # above the exact sizes: what does not go through is worked out there, the rest lies on a cubic
            ask = float(x), float(n), float(k), tuple(tuple(map(float, s)) for s in SHAPES)
            (area, _, here), (_, _, there) = far.outside(*ask), other.outside(*ask)
            through = p / area - here[0]
            rest.append(area * (there[0] + [sum(w * through[i] for i, w in truth.four(ANGLES, v)) for v in MIDDLE]))
        exact = np.concatenate([low["table", n, k]["matrix"][:, 0, 1::2], mixed(got, n, k, HIGH, at=2)[2][:, 0], rest])
        lines = np.log(day @ own)
        light(f"angles {index(n, k)}", np.exp((lines[..., 1:] + lines[..., :-1]) / 2), day @ exact, MIDDLE)

    lines = (out / "verdict.txt").read_text(encoding="utf8").splitlines()
    undecided = [line for line in lines if "  UNDECIDED " in line]
    failed = [line for line in lines if "  ok " not in line and "  UNDECIDED " not in line]
    print(f"\n{len(lines)} checks; {len(failed)} failed, {len(undecided)} undecided", *failed, *undecided, sep="\n")
    print("\nK2:", "NOT PASSED" if failed else "NO RESULT, a control lacks its digits" if undecided else "PASSED")


if __name__ == "__main__":
    dict(share=share, compact=compact, formula=formula, list=listed, low=low, hands=hands, digits=digits, same=same, nasa=nasa, table=table, verdict=verdict)[sys.argv[1]](*sys.argv[2:])
