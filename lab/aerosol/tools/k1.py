"""K1: may the faster solver, tmatrix-fast.rs, take the place of tmatrix.rs? K1.md says what is asked; this file is that to the letter.

usage: k1.py list <particles.json>                                    the control particles, drawn from K1.md's rule; nothing is computed
       k1.py hand <old> <new> <particles.json> <number> <of> <out>    a share of them: the old solver, the new one, the control in 160 digits, and
                                                                      from there more waves alone and more points alone
       k1.py digits <new> <out>                                       the arithmetic that only the new solver has, against exact numbers
       k1.py spheres <new> <out>                                      spheres against Mie theory, 0 and 180 degrees too
       k1.py dipoles <new> <adda> <out>                               discrete dipoles where 64 digits are needed
       k1.py table <old hands> <new hands> <out>                      the whole table by both, particle by particle
       k1.py speed <old> <new> <out>                                  both on one machine, in turns; decides nothing about the numbers
       k1.py verdict <folder of all outs>                             accepted, not accepted, undecided or no result
"""

import hashlib
import json
import os
import re
import struct
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import hybrid
import spheroids
from kernel import DEGREES, ring, say

SEED = "K1"  # if this list is ever spent on a change of the solver, the next one is "K1b"
NEAR = np.degrees([1e-4, 2e-4, 4e-4])  # the old solver takes the first of these for 0
ANGLES = np.concatenate([spheroids.ANGLES, NEAR, 180 - NEAR])
SWITCH = dict(pairs=28.0, long=45.0, fours=64.0)  # digits lost at which the solver takes more of them
REGION = dict(n=(1.32, 1.60), x=(0.2, float(hybrid.X[-1])), slim=(1.05, 3.0), k=(1e-4, 0.08))
CORNER = REGION | dict(n=(1.5, 1.6), x=(33.0, float(hybrid.X[-1])), slim=(2.6, 3.0))  # the slenderest, largest and densest
COUNT = dict(region=1200, pairs=60, long=60, fours=10, worst=10, larger=6)  # of the switches on either side
GATE = dict(cross=1e-7, element=1e-6, end=1e-6, forward=1e-10)
CUT = dict(cross=1e-4, element=1e-2)  # amendment 7, "order", for a single particle: what more waves or more points may change
SPARE = 12  # digits that the control keeps beyond the rule
LOSS = 28  # bits that the functions under an integral may have lost, as the control counts them; the rule's own count takes 12
EVERY = "old", "rule", "control", "waves +2", "points x1.5"
HEAVY = "waves +4", "points x2"  # a second step, for all but the group `region`
LESS = "-4", "-8", "-12"  # digits taken away at the switches, to see how much there is to spare; decides nothing
RUNS = EVERY + HEAVY + LESS
MINUTES = 40  # for one run of one particle; what takes longer has no result


def waves(n, ratio, x):
    """The number that both solvers take, amendment 8."""
    slim = max(ratio, 1 / ratio) - 1
    long = x * max(ratio ** (2 / 3), ratio ** (-1 / 3))
    w = long + 4.05 * np.cbrt(long) + 0.25 * x * slim + 2 + 14.5 * (max(n - 1.32, 0) / 0.28) ** 1.5
    w += 4.5 * slim**0.7 / 16 * max(x - (24 if ratio > 1 else 40), 0) + (1 + 0.25 * max(x - 41, 0) if ratio > 1 else 0)
    return int(np.floor(w + 0.5))


def lost(n, ratio, x):
    return waves(n, ratio, x) * abs(np.log10(ratio))


def draw(kind, number, limits):
    """One particle from SHA-256 of its name: index, shape and size, none on a node of the table."""
    for attempt in range(100000):
        b = hashlib.sha256(f"{SEED}|{kind}|{number}|{attempt}".encode()).digest()
        u = [int.from_bytes(b[i : i + 6], "big") / 2**48 for i in range(0, 30, 6)]
        between = lambda lo_hi, v: lo_hi[0] * (lo_hi[1] / lo_hi[0]) ** v
        n = limits["n"][0] + (limits["n"][1] - limits["n"][0]) * u[0]
        k = 0.0 if u[1] < 0.25 else between(limits["k"], (u[1] - 0.25) / 0.75)
        slim, x = between(limits["slim"], u[2]), between(limits["x"], u[3])
        ratio = slim if u[4] < 0.5 else 1 / slim
        n, k, ratio, x = round(n, 4), float(f"{k:.3g}"), round(ratio, 4), round(x, 4)
        if abs(hybrid.REAL - n).min() < 0.005 or abs(np.log(hybrid.X / x)).min() < 0.01 or abs(np.log(hybrid.SHAPES[:, 0] / ratio)).min() < 0.003:
            continue
        if limits.get("lost", lambda v: True)(lost(n, ratio, x)):
            return dict(kind=kind, n=n, k=k, ratio=ratio, x=x, lost=round(float(lost(n, ratio, x)), 2))
    raise ValueError((kind, number))


def particles():
    out = [draw("region", i, REGION) for i in range(COUNT["region"])]
    for name, at in SWITCH.items():
        for side, inside in (("below", lambda v, at=at: at - 1 <= v < at), ("above", lambda v, at=at: at <= v < at + 1)):
            out += [draw(f"{name} {side}", i, (CORNER if name == "fours" else REGION) | dict(lost=inside)) for i in range(COUNT[name])]
    # the largest losses in the table's region, and larger sizes up to the references of the tail
    out += [draw("worst", i, CORNER | dict(lost=lambda v: v >= 66)) for i in range(COUNT["worst"])]
    out += [draw("larger", i, REGION | dict(x=(41.0, 60.0), slim=(1.05, 2.21))) for i in range(COUNT["larger"])]
    return out


def solve(program, p, work, run="rule", threads=1, angles=ANGLES):
    """One particle, one of RUNS. Everything but "old" is the new program. The control has 160 digits in the functions, 80 in the
    elimination and keeps SPARE digits more; the runs with more waves or more points are that control with nothing else changed."""
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    a, b, out = work / "shape.txt", work / "angles.txt", work / "out.txt"
    a.write_text(f"{p['ratio']!r} 1.0\n")
    b.write_text("\n".join(repr(float(v)) for v in angles))
    out.unlink(missing_ok=True)
    w = waves(p["n"], p["ratio"], p["x"])
    more, points = int(run[7:]) if run.startswith("waves") else 0, int(w * 1.1) + 10  # as both programs take them
    density, asked = 1.1, 20 + 0.36 * lost(p["n"], p["ratio"], p["x"])
    if more:  # more waves alone: the points stay
        density = (int(w * 1.1) + 0.5) / (w + more)
    if run.startswith("points"):
        density = 1.1 * float(run[8:])
        points = int(w * density) + 10
    ask = [program, repr(p["n"]), repr(p["k"]), a, repr(p["x"]), b, out, threads, more, repr(density)]
    if run in ("old", "rule"):
        ask += [SWITCH["pairs"], 0, SWITCH["fours"]]
    elif run in LESS:
        ask += [SWITCH["pairs"], 0, SWITCH["fours"], asked + float(run), SWITCH["long"]]
    else:  # functions and elimination at their highest level, whatever is lost
        ask += [0, 0, 0, asked + SPARE, 0, 0, 0, LOSS]
    start = time.perf_counter()
    said = subprocess.run([str(v) for v in ask], check=True, capture_output=True, text=True, timeout=60 * MINUTES).stderr
    took = time.perf_counter() - start
    q = np.loadtxt(out)
    if q.shape != (6 + 6 * len(angles),) or not np.isfinite(q).all() or not (q[6 : 6 + len(angles)] > 0).all():
        raise ValueError("a number that is not finite, or no light in a direction")
    if int(re.search(r"waves (\d+)", said)[1]) != w + more:
        raise ValueError("other waves than amendment 8 asks: " + said)
    if run != "old" and int(re.search(r"points (\d+)", said)[1]) != points:
        raise ValueError("other points than asked: " + said)
    short = re.search(r"short (\d+)", said)
    return np.concatenate([q[1:6], q[6:], [took, float(short[1]) if short else 0.0]])


def runs(kind):
    """What is computed of a particle."""
    return EVERY + (HEAVY if kind != "region" else ()) + (LESS if kind not in ("region", "larger") else ())


def seconds(p):
    return hybrid.cost(p["n"], p["k"], p["ratio"], p["x"])


def share(which, number, of):
    """Dealt by cost, the dearest first, each to the hand that has the least."""
    load, held = [0.0] * of, [[] for _ in range(of)]
    for i in sorted(range(len(which)), key=lambda i: -seconds(which[i])):
        h = load.index(min(load))
        load[h] += seconds(which[i]) * (1.2 + 0.3 * (len(runs(which[i]["kind"])) - 2)) + 0.1 * len(runs(which[i]["kind"]))
        held[h].append(i)
    return held[number]


def hand(old, new, path, number, of, out):
    which = json.loads(Path(path).read_text())
    assert which == particles(), "not the list of K1.md"
    mine, out = share(which, int(number), int(of)), Path(out)
    got, why = np.full((len(mine), len(RUNS), 7 + 6 * ANGLES.size), np.nan), []

    def one(at):
        """What fails or takes too long leaves its place empty, with the reason, and the other runs go on."""
        k, r = at
        i, run = mine[k], RUNS[r]
        try:
            got[k, r] = solve(old if run == "old" else new, which[i], out / f"work{i}-{r}", run)
        except Exception as e:
            why.append(f"{i} {run}: {type(e).__name__} {str(e)[-300:]}")

    with ThreadPoolExecutor(os.cpu_count()) as pool:
        list(pool.map(one, [(k, r) for k, i in enumerate(mine) for r in range(len(RUNS)) if RUNS[r] in runs(which[i]["kind"])]))
    np.savez_compressed(out / f"hand{number}.npz", which=mine, got=got, why=np.array(why, str))
    print(len(mine), "particles;", len(why), "runs without a result", *why, sep="\n")


def elements(q):
    return q[..., 5:-2].reshape(*q.shape[:-1], 6, ANGLES.size)


def compare(a, b, left_out=False):
    """Rows of `solve`, `a` being the reference: the largest relative difference of extinction and scattering; and of any element in any
    direction, |b - a| over P11 of the reference in the same direction. Never over the element itself, which may pass through zero, and
    never over the largest P11 or a mean, which would hide the dim directions. `left_out`: without 0 and 180 degrees (K1.md, section 5)."""
    m, n = elements(a), elements(b)
    use = np.ones(ANGLES.size, bool)
    use[[0, spheroids.ANGLES.size - 1]] = not left_out
    return np.abs(b[..., :2] / a[..., :2] - 1).max(-1), (np.abs(n - m) / m[..., :1, :])[..., use].max((-1, -2))


def ends(q):
    """Straight on and straight back against what the angles beside them lead to: light is even there. Over P11."""
    m = elements(q)
    s = spheroids.ANGLES.size
    off = [np.abs((4 * m[..., s + at + 1] - m[..., s + at + 2]) / 3 - m[..., end]) / m[..., :1, end] for end, at in ((0, 0), (s - 1, 3))]
    return np.max(off, (0, -1))


def tell(out, what, value, gate, undecided="", note=""):
    """As `say`; but where the measure itself failed, the line is neither passed nor failed."""
    if not undecided:
        return say(out, what, value, gate, note)
    line = f"{what:66}{value:8.1e}  gate {gate:.0e}  UNDECIDED {undecided}"
    print(line, flush=True)
    with open(Path(out) / "verdict.txt", "a", encoding="utf8") as f:
        f.write(line + "\n")


def whole(words):
    """An exact number as an integer times 2^-1400."""
    out = 0
    for w in words:
        b = int(w, 16)
        e, f = b >> 52 & 0x7FF, b & (1 << 52) - 1
        v = (f | 1 << 52) << (e + 325) if e else 0
        out += -v if b >> 63 else v
    return out


def digits(program, out, count="4000"):
    text = subprocess.run([program, "trial", count], check=True, capture_output=True, text=True).stdout
    worst, seen, short = {}, {}, 0

    def note(key, off):
        worst[key], seen[key] = max(worst.get(key, 0), float(off)), seen.get(key, 0) + 1

    for line in text.splitlines():
        level, what, *w = line.split()
        if level == "products":
            parts, points, keep, bad = int(what), int(w[0]), int(w[1]), int(w[2])
            v = [whole(w[k : k + parts]) for k in range(3, 3 + 2 * points * 16 * parts, parts)]
            r = w[3 + 2 * points * 16 * parts :]
            a, b, short = v[: 8 * points], v[8 * points :], short + bad
            limbs = 5 if parts == 10 else 3
            assert len(r) == 48 * limbs, line[:40]
            for i in range(4):
                for j in range(12):
                    exact = sum(a[(q * points + g) * 4 + i] * b[(q * points + g) * 12 + j] for q in range(2) for g in range(points))
                    got = whole(r[(i * 12 + j) * limbs : (i * 12 + j) * limbs + limbs]) << 1400
                    note(f"products of {parts} doubles, over what is asked", Fraction(abs(got - exact) << keep, abs(exact)))
        else:
            n = dict(pairs=2, threes=3, fives=5, tens=10)[level]
            v = [sum((Fraction(struct.unpack(">d", bytes.fromhex(q))[0]) for q in w[k : k + n]), Fraction(0)) for k in range(0, len(w), n)]
            if what == "fused":
                e, a, b, c, d, r = v
                note(f"{level}, e + a b + c d", abs(e + a * b + c * d - r) / max(abs(e), abs(a * b), abs(c * d)))
            else:
                a, b, r = v
                off = dict(sum=lambda: abs(a + b - r) / max(abs(a), abs(b)), product=lambda: abs(a * b - r) / abs(a * b), inverse=lambda: abs(a * r - 1), root=lambda: abs(r * r - a * a) / (a * a))
                note(f"{level}, {what}", off[what]())
    assert len(worst) == 14 and min(seen.values()) >= 4000, seen
    for key, v in worst.items():
        say(out, f"arithmetic: {key}", v, 8 if "products" in key else dict(pairs=1e-30, threes=1e-45, fives=1e-74, tens=1e-150)[key.split(",")[0]])
    say(out, "arithmetic: products that ended without their digits", short, 0)
    levels = subprocess.run([sys.executable, str(Path(__file__).with_name("digits.py")), program], capture_output=True, text=True)
    print(levels.stdout, levels.stderr)
    say(out, "arithmetic: the three levels by digits.py, 0 if passed", levels.returncode, 0)


def spheres(program, out):
    import optics

    for x in (0.5, 3.0, 12.0, 40.0, 88.0):
        for n, k in ((1.32, 0.0), (1.6, 0.0), (1.52, 0.02)):
            got = solve(program, dict(n=n, k=k, ratio=1.0, x=x), Path(out) / "work", angles=spheroids.ANGLES)
            m = got[5:-2].reshape(6, -1)
            _, qe, qs, s1, s2 = optics.spheres(2 * np.pi, complex(n, -k), np.array([x]), spheroids.ANGLES)
            a, b, cross = np.abs(s1[0]) ** 2, np.abs(s2[0]) ** 2, s2[0] * np.conj(s1[0])
            # efficiency to cross-section / volume; P11 has the scattering for its mean
            mie = np.array([(a + b) / 2, (b - a) / 2, (a + b) / 2, cross.real, cross.imag, cross.real]) * 3 / x**3
            say(out, f"sphere, x {x:g}, {n} + {k}i: extinction, scattering", max(abs(got[0] / (qe[0] * 0.75 / x) - 1), abs(got[1] / (qs[0] * 0.75 / x) - 1)), 1e-6)
            sign = np.where(np.sum(mie * m, 1) < 0, -1.0, 1.0)[:, None]  # the sense of P34 is a convention
            say(out, f"sphere, x {x:g}, {n} + {k}i: any element, any direction", (np.abs(m - sign * mie) / mie[0]).max(), 1e-6)


OUTSIDE = dict(n=1.33, k=0.01, ratio=3.0, x=17.0)


def dipoles(program, adda, out):
    p, adda, out = OUTSIDE, Path(adda).resolve(), Path(out)
    edge = np.degrees(np.arccos(np.linspace(1, 0, 5)))  # the axis over half a sphere in four equal parts, 17 values in each

    def one(job):
        fine, part = job
        work = out / f"dipoles{fine}-{part}"
        work.mkdir(parents=True, exist_ok=True)
        line = "{}:\nmin={}\nmax={}\nJmin={}\nJmax={}\neps={}\nequiv={}\nperiodic={}\n"
        turns = (("alpha", 0, 360, 2, 6, 0, "true", "true"), ("beta", repr(float(edge[part])), repr(float(edge[part + 1])), 4, 4, 0, "false", "false"), ("gamma", 0, 0, 1, 1, 0, "true", "true"))
        (work / "turns.dat").write_text("".join(line.format(*t) for t in turns))
        ask = [adda, "-shape", "ellipsoid", 1, p["ratio"], "-eq_rad", p["x"], "-m", p["n"], p["k"], "-dpl", fine, "-ntheta", 180, "-orient", "avg", "turns.dat", "-dir", "run"]
        with open(work / "print.txt", "w") as log:
            subprocess.run([str(a) for a in ask], cwd=work, check=True, stdout=log)
        cross = {a: float(b) for a, b in re.findall(r"(\w+)\s*=\s*(\S+)", (work / "run" / "CrossSec").read_text())}
        q = np.array([line.split() for line in (work / "run" / "mueller").read_text().splitlines()[1:]], float)
        assert np.allclose(q[:, 0], DEGREES)
        return np.concatenate([[cross["Cext"], cross["Cext"] - cross["Cabs"]], 4 * np.pi * q[:, 1]])

    jobs = [(fine, part) for fine in (18, 12) for part in range(4)]
    with ThreadPoolExecutor(4) as pool:
        got = np.array(list(pool.map(one, jobs))).reshape(2, 4, -1).mean(1)
    fine, rough = ((q[0], q[1], q[2:] / q[1]) for q in got)
    ours = solve(program, p, out / "work", angles=DEGREES)
    volume, p11 = 4 / 3 * np.pi * p["x"] ** 3, ours[5:-2].reshape(6, -1)[0] / ours[1]
    head = f"dipoles, x {p['x']:g}, {p['ratio']:g} : 1, {p['n']} + {p['k']}i, {lost(p['n'], p['ratio'], p['x']):.0f} digits lost"
    own = np.abs(ring(DEGREES, np.log(rough[2] / fine[2]))).max()
    print(f"{head}: 12 a wavelength against 18, any ring {own:.1e}")
    open_ = "" if own <= 3e-2 else f"12 and 18 dipoles a wavelength differ by {own:.1e}, more than 3e-02"
    rings = ring(DEGREES, np.log(fine[2] / p11))
    tell(out, f"{head}: extinction, scattering", max(abs(fine[0] / volume / ours[0] - 1), abs(fine[1] / volume / ours[1] - 1)), 1e-2, open_)
    tell(out, f"{head}: P11 in every ring", np.abs(rings).max(), 3e-2, open_, "by ring, %: " + " ".join(f"{100 * r:+.2f}" for r in rings))


def table(old, new, out):
    a, b = ({f.name: f for f in Path(d).glob("**/hand*.npz")} for d in (old, new))
    assert set(a) == set(b), sorted(set(a) ^ set(b))
    cross = element = count = 0
    for name in a:
        p, q = np.load(a[name]), np.load(b[name])
        assert (p["particle"] == q["particle"]).all(), name
        m, n = p["matrix"], q["matrix"]
        cross = max(cross, np.abs(q["sums"][:, :2] / p["sums"][:, :2] - 1).max())
        element = max(element, (np.abs(n - m) / m[:, :1])[..., 1:-1].max())
        count += len(m)
    assert count == hybrid.REAL.size * hybrid.IMAG.size * len(hybrid.SHAPES) * hybrid.X.size, count
    say(out, f"the table, {count}: old and new, extinction and scattering", cross, GATE["cross"])
    say(out, f"the table, {count}: old and new, any element, any direction", element, GATE["element"])


def speed(old, new, out):
    """Old, new, new, old, each on one thread with nothing beside it; and the table's own time by classes of what is lost."""
    t = [(hybrid.cost(n, k, r, x), n, k, r, x) for n in hybrid.REAL for k in hybrid.IMAG for r in hybrid.SHAPES[:, 0] for x in hybrid.X]
    level = np.digitize([lost(n, r, x) for _, n, _, r, x in t], list(SWITCH.values()))
    out, total = Path(out), np.zeros((4, 2))
    out.mkdir(parents=True, exist_ok=True)
    lines = [subprocess.run("lscpu | grep 'Model name'", shell=True, capture_output=True, text=True).stdout.strip()]
    for c in range(4):
        inside = sorted((t[i] for i in np.flatnonzero(level == c)), reverse=True)
        load = np.cumsum([q[0] for q in inside])
        # the particles that stand at equal shares of this class's time
        for f in ((0.1, 0.3, 0.5, 0.7, 0.9) if c < 3 else (0.5,)):
            _, n, k, r, x = inside[int(np.searchsorted(load, f * load[-1]))]
            p = dict(n=float(n), k=float(k), ratio=float(r), x=float(x))
            a, b, b2, a2 = (solve(prog, p, out / "work", "old" if prog == old else "rule")[-2] for prog in (old, new, new, old))
            total[c] += a + a2, b + b2
            lines.append(f"{'pairs|fours, short elimination|fours, long elimination|sixes'.split('|')[c]:28} x {x:6.2f} ratio {r:.2f} n {n:.2f} k {k:.3f}: {(a + a2) / 2:8.2f} s and {(b + b2) / 2:7.2f} s, {(a + a2) / (b + b2):5.1f} times; again {abs(a - a2) / (a + a2):.0%} {abs(b - b2) / (b + b2):.0%}")
            print(lines[-1], flush=True)
        weight = load[-1]
        lines.append(f"  class: {total[c, 0] / total[c, 1]:.1f} times; {weight / 3600:.1f} hours of the old table")
    old_time = np.array([sum(q[0] for q, l in zip(t, level) if l == c) for c in range(4)])
    lines.append(f"the whole table, by these classes: {old_time.sum() / (old_time * total[:, 1] / total[:, 0]).sum():.1f} times")
    (out / "speed.txt").write_text("\n".join(lines) + "\n", encoding="utf8")
    print("\n".join(lines[-1:]))


PARTS = {  # the lines that every part has to bring; one that is not there is a missing result, not a passed one
    "arithmetic": 16,
    "sphere": 30,
    "dipoles, x 17": 2,
    "the table": 2,
    "first": 40,
    "amendment 7, the solver": 72,
}


def part(line):
    for name in ("arithmetic", "sphere", "dipoles, x 17", "the table", "first"):
        if line.startswith(name):
            return name
    return "K2: tail and nodes" if line.startswith(("tail ", "between the nodes")) else "amendment 7, the solver"


def verdict(folder):
    folder, which = Path(folder), particles()
    out = folder / "verdict"
    out.mkdir(parents=True, exist_ok=True)
    (out / "verdict.txt").unlink(missing_ok=True)
    got, why = np.full((len(which), len(RUNS), 7 + 6 * ANGLES.size), np.nan), []
    for f in folder.glob("**/hand*.npz"):
        d = np.load(f)
        if "got" in d:
            assert np.isnan(got[d["which"]]).all(), f
            got[d["which"]] = d["got"]
            why += list(d["why"])
    kinds = np.array([p["kind"] for p in which])
    asked = np.array([[r in runs(k) for r in RUNS] for k in kinds])
    there = np.isfinite(got).all(-1)
    needed = asked & ~np.isin(RUNS, LESS)
    empty = [f"{i} {RUNS[r]}" for i, r in np.argwhere(needed & ~there)]
    print(f"{len(which)} control particles, {needed.sum()} runs that decide, {len(empty)} of them without a result", *empty[:50], *why[:50], sep="\n    ")
    run = {name: got[:, r] for r, name in enumerate(RUNS)}
    for kind in dict.fromkeys(kinds):
        at = np.flatnonzero((kinds == kind) & (there | ~needed).all(1))  # what is missing is counted above, and here the rest is judged
        if not at.size:
            continue
        old, new, control = (run[r][at] for r in EVERY[:3])
        whose = lambda v: "n {n} k {k} ratio {ratio} x {x} lost {lost}".format(**which[at[int(v.argmax())]])
        head = f"{kind}, {len(at)}"

        def pair(what, a, b, gate, open_=np.zeros(len(at), bool), **more):
            """A difference beyond the gate fails. A particle whose control lacks digits itself decides nothing, however well it agrees."""
            for name, v in zip(("cross", "element"), compare(a, b, **more)):
                text = f"{head}: {what}, " + dict(cross="extinction and scattering", element="any element, any direction")[name]
                if (~open_).any():
                    tell(out, text, np.where(open_, 0, v).max(), gate[name], note=whose(np.where(open_, 0, v)))
                if open_.any():
                    tell(out, text, v[open_].max(), gate[name], f"{open_.sum()} particles, the control lacks digits itself")

        lacks = control[:, -1] > 0
        pair("old and new", old, new, GATE, left_out=True)
        pair("digits, the rule against the control", control, new, GATE, lacks)
        for name in ("waves +2", "points x1.5", *(HEAVY if kind != "region" else ())):
            pair(f"{name} alone", control, run[name][at], CUT, lacks | (run[name][at][:, -1] > 0))
        say(out, f"{head}: 0 and 180 from the angles beside them", ends(new).max(), GATE["end"], whose(ends(new)))
        above = np.max([(np.abs(elements(q)[:, 1:]) / elements(q)[:, :1]).max((1, 2)) - 1 for q in (old, new, control)], 0)
        say(out, f"{head}: an element above P11, by so much of it", max(above.max(), 0), 1e-6, whose(above))
        say(out, f"{head}: straight on, optical theorem", new[:, 4].max(), GATE["forward"], whose(new[:, 4]))
        say(out, f"{head}: reciprocity", new[:, 3].max(), hybrid.GATES["reciprocity"], whose(new[:, 3]))
        say(out, f"{head}: reciprocity over the greater of 1e-6 and twice the old", (new[:, 3] / np.maximum(1e-6, 2 * old[:, 3])).max(), 1.0)
        clear = np.array([which[i]["k"] == 0 for i in at])
        if clear.any():
            say(out, f"{head}: energy, nothing absorbed", new[clear, 2].max(), hybrid.GATES["energy"], whose(np.where(clear, new[:, 2], 0)))
        held = new[:, -1] == 0
        print(f"    the rule's digits: reached in {held.sum()} particles; not reachable at the rule's level in {(~held & ~lacks).sum()}, decided by the control alone; the control lacks them too in {lacks.sum()}")
        if LESS[0] in runs(kind):
            print("    fewer digits kept (decides nothing), any element:", "; ".join(f"{r}: {np.nanmax(compare(control, run[r][at])[1]):.0e}" for r in LESS))
    for f in sorted(folder.glob("*/verdict.txt")):
        if f.parent != out:
            with open(out / "verdict.txt", "a", encoding="utf8") as every:
                every.write(f.read_text(encoding="utf8"))
    lines = (out / "verdict.txt").read_text(encoding="utf8").splitlines()
    groups = tuple(f"{k}, " for k in dict.fromkeys(kinds))
    own = [line for line in lines if line.startswith(groups)]
    rest = {name: [line for line in lines if not line.startswith(groups) and part(line) == name] for name in (*PARTS, "K2: tail and nodes")}
    missing = [f"{name}: {len(rest[name])} lines of {n}" for name, n in PARTS.items() if len(rest[name]) != n]
    decide = own + [line for name in PARTS for line in rest[name]]
    undecided = [line for line in decide if "  UNDECIDED " in line]
    failed = [line for line in decide if "  ok " not in line and "  UNDECIDED " not in line]
    print("\nof other parts:", *(f"{name}: {len(v)} lines, {sum('  ok ' in q for q in v)} passed" for name, v in rest.items()), sep="\n    ")
    print(f"\n{len(decide)} checks decide K1; {len(failed)} failed, {len(undecided)} undecided", *failed, *undecided, sep="\n")
    if empty or missing:
        print(f"without a result: {len(empty)} runs of control particles", *missing, sep="\n    ")
    # what is known to be wrong is wrong whatever else is missing; what is missing or undecided is never a pass
    print("\nK1:", "NOT ACCEPTED" if failed else "NO RESULT, not complete" if empty or missing else "UNDECIDED" if undecided else "ACCEPTED")
    if not failed:
        print("""by region, what speaks for it:
    up to 16 digits lost: old solver, control, waves, points; and outside: Mishchenko's program, discrete dipoles
    29 digits lost: the same; and outside: discrete dipoles, one particle, if they came out decided
    from 45 lost, the elimination in 48 digits: from inside only
    from 64 lost, the functions in 96 digits: from inside only. NOT CONFIRMED INDEPENDENTLY""")


if __name__ == "__main__":
    if sys.argv[1] == "list":
        got = particles()
        Path(sys.argv[2]).write_text(json.dumps(got))
        for kind in dict.fromkeys(p["kind"] for p in got):
            q = [p for p in got if p["kind"] == kind]
            print(f"{kind:12} {len(q):5}  lost {min(p['lost'] for p in q):5.1f} to {max(p['lost'] for p in q):5.1f}  x {min(p['x'] for p in q):5.1f} to {max(p['x'] for p in q):5.1f}  the old solver about {sum(map(seconds, q)) / 3600:.2f} hours of a thread")
        print("SHA-256 of the list", hashlib.sha256(json.dumps(got).encode()).hexdigest())
    else:
        dict(hand=hand, digits=digits, spheres=spheres, dipoles=dipoles, table=table, speed=speed, verdict=verdict)[sys.argv[1]](*sys.argv[2:])
