"""K1: may the faster solver, tmatrix-fast.rs, take the place of tmatrix.rs? K1.md says what is asked; this file is that to the letter.

usage: k1.py list <particles.json>                                    the control particles, drawn from K1.md's rule; nothing is computed
       k1.py hand <old> <new> <particles.json> <number> <of> <out>    a share of them, by the old solver, the new one, and the new one with digits to spare
       k1.py digits <new> <out>                                       the arithmetic that only the new solver has, against exact numbers
       k1.py spheres <new> <out>                                      spheres against Mie theory, 0 and 180 degrees too
       k1.py dipoles <new> <adda> <out>                               discrete dipoles where 64 digits are needed
       k1.py table <old hands> <new hands> <out>                      the whole table by both, particle by particle
       k1.py speed <old> <new> <out>                                  both on one machine, in turns; decides nothing about the numbers
       k1.py verdict <folder of all outs>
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
LESS = 4, 8, 12  # digits taken away, to see how much there is to spare; decides nothing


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


def solve(program, p, work, *, new=False, spare=0, inside=False, threads=1, angles=ANGLES):
    """One particle. Spare digits: all kept digits more by so many, the long elimination always, and the next level of numbers."""
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    a, b, out = work / "shape.txt", work / "angles.txt", work / "out.txt"
    a.write_text(f"{p['ratio']!r} 1.0\n")
    b.write_text("\n".join(repr(float(v)) for v in angles))
    pairs, fours = hybrid.DIGITS
    if spare > 0:
        pairs, fours = 0, 48
    ask = [program, repr(p["n"]), repr(p["k"]), a, repr(p["x"]), b, out, threads, 0, 1.1, pairs, int(inside), fours]
    if new and spare:
        ask += [float(20 + 0.36 * lost(p["n"], p["ratio"], p["x"]) + spare), 0 if spare > 0 else SWITCH["long"]]
    start = time.perf_counter()
    said = subprocess.run([str(v) for v in ask], check=True, capture_output=True, text=True).stderr
    took = time.perf_counter() - start
    q = np.loadtxt(out)
    assert np.isfinite(q).all(), p
    assert int(re.search(r"waves (\d+)", said)[1]) == waves(p["n"], p["ratio"], p["x"]), said  # both take the waves of amendment 8
    short = re.search(r"short (\d+)", said)
    return np.concatenate([q[1:6], q[6:], [took, float(short[1]) if short else np.nan]])


def seconds(p):
    return hybrid.cost(p["n"], p["k"], p["ratio"], p["x"])


def share(which, number, of):
    """Dealt by cost, the dearest first, each to the hand that has the least."""
    load, held = [0.0] * of, [[] for _ in range(of)]
    for i in sorted(range(len(which)), key=lambda i: -seconds(which[i])):
        h = load.index(min(load))
        load[h] += seconds(which[i]) * 1.3 + 0.1
        held[h].append(i)
    return held[number]


def hand(old, new, path, number, of, out):
    which = json.loads(Path(path).read_text())
    assert which == particles(), "not the list of K1.md"
    mine, out = share(which, int(number), int(of)), Path(out)

    def one(i):
        p, work = which[i], out / f"work{i}"
        less = [solve(new, p, work, new=True, spare=-v) for v in LESS] if p["kind"] not in ("region", "larger") else []
        return i, [solve(old, p, work), solve(new, p, work, new=True), solve(new, p, work, new=True, spare=12), *less]

    with ThreadPoolExecutor(os.cpu_count()) as pool:
        got = dict(pool.map(one, mine))
    np.savez_compressed(out / f"hand{number}.npz", which=mine, three=[got[i][:3] for i in mine], less=[got[i][3:] if len(got[i]) > 3 else np.full((3, len(got[i][0])), np.nan) for i in mine])


def compare(a, b):
    """Rows of `solve`: largest difference of extinction and scattering; of any element over P11, 0 and 180 degrees left out."""
    m, n = (q[..., 5:-2].reshape(*q.shape[:-1], 6, ANGLES.size) for q in (a, b))
    inner = np.ones(ANGLES.size, bool)
    inner[[0, spheroids.ANGLES.size - 1]] = False
    return np.abs(b[..., :2] / a[..., :2] - 1).max(-1), (np.abs(n - m) / m[..., :1, :])[..., inner].max((-1, -2))


def ends(q):
    """Straight on and straight back against what the angles beside them lead to: light is even there. Over P11."""
    m = q[..., 5:-2].reshape(*q.shape[:-1], 6, ANGLES.size)
    s = spheroids.ANGLES.size
    off = [np.abs((4 * m[..., s + at + 1] - m[..., s + at + 2]) / 3 - m[..., end]) / m[..., :1, end] for end, at in ((0, 0), (s - 1, 3))]
    return np.max(off, (0, -1))


def whole(words):
    """An exact number as an integer times 2^-1400."""
    out = 0
    for w in words:
        b = int(w, 16)
        e, f = b >> 52 & 0x7FF, b & (1 << 52) - 1
        v = (f | 1 << 52) << (e + 325) if e else 0
        out += -v if b >> 63 else v
    return out


def digits(program, out):
    text = subprocess.run([program, "trial", "4000"], check=True, capture_output=True, text=True).stdout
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
            for i in range(4):
                for j in range(12):
                    exact = sum(a[(q * points + g) * 4 + i] * b[(q * points + g) * 12 + j] for q in range(2) for g in range(points))
                    got = whole(r[(i * 12 + j) * 3 : (i * 12 + j) * 3 + 3]) << 1400
                    note(f"products of {parts} doubles, over what is asked", Fraction(abs(got - exact) << keep, abs(exact)))
        elif level == "threes" or what == "fused":
            n = 2 if level == "pairs" else 3
            v = [sum((Fraction(struct.unpack(">d", bytes.fromhex(q))[0]) for q in w[k : k + n]), Fraction(0)) for k in range(0, len(w), n)]
            if what == "fused":
                e, a, b, c, d, r = v
                note(f"{level}, e + a b + c d", abs(e + a * b + c * d - r) / max(abs(e), abs(a * b), abs(c * d)))
            else:
                a, b, r = v
                note(f"{level}, {what}", abs(a + b - r) / max(abs(a), abs(b)) if what == "sum" else abs(a * b - r) / abs(a * b))
    assert len(worst) == 7 and min(seen.values()) >= 4000, seen
    for key, v in worst.items():
        say(out, f"arithmetic: {key}", v, 8 if "products" in key else 1e-30 if "pairs" in key else 1e-45)
    say(out, "arithmetic: products that ended without their digits", short, 0)


def spheres(program, out):
    import optics

    for x in (0.5, 3.0, 12.0, 40.0, 88.0):
        for n, k in ((1.32, 0.0), (1.6, 0.0), (1.52, 0.02)):
            got = solve(program, dict(n=n, k=k, ratio=1.0, x=x), Path(out) / "work", new=True, angles=spheroids.ANGLES)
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
    ours = solve(program, p, out / "work", new=True, angles=DEGREES)
    volume, p11 = 4 / 3 * np.pi * p["x"] ** 3, ours[5:-2].reshape(6, -1)[0] / ours[1]
    head = f"dipoles, x {p['x']:g}, {p['ratio']:g} : 1, {p['n']} + {p['k']}i, {lost(p['n'], p['ratio'], p['x']):.0f} digits lost"
    say(out, f"{head}: 12 a wavelength against 18", np.abs(ring(DEGREES, np.log(rough[2] / fine[2]))).max(), 3e-2, "if this fails, dipoles are UNDECIDED")
    rings = ring(DEGREES, np.log(fine[2] / p11))
    say(out, f"{head}: extinction, scattering", max(abs(fine[0] / volume / ours[0] - 1), abs(fine[1] / volume / ours[1] - 1)), 1e-2)
    say(out, f"{head}: P11 in every ring", np.abs(rings).max(), 3e-2, "by ring, %: " + " ".join(f"{100 * r:+.2f}" for r in rings))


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
            a, b, b2, a2 = (solve(prog, p, out / "work", new=prog == new)[-2] for prog in (old, new, new, old))
            total[c] += a + a2, b + b2
            lines.append(f"{'pairs|fours, short elimination|fours, long elimination|sixes'.split('|')[c]:28} x {x:6.2f} ratio {r:.2f} n {n:.2f} k {k:.3f}: {(a + a2) / 2:8.2f} s and {(b + b2) / 2:7.2f} s, {(a + a2) / (b + b2):5.1f} times; again {abs(a - a2) / (a + a2):.0%} {abs(b - b2) / (b + b2):.0%}")
            print(lines[-1], flush=True)
        weight = load[-1]
        lines.append(f"  class: {total[c, 0] / total[c, 1]:.1f} times; {weight / 3600:.1f} hours of the old table")
    old_time = np.array([sum(q[0] for q, l in zip(t, level) if l == c) for c in range(4)])
    lines.append(f"the whole table, by these classes: {old_time.sum() / (old_time * total[:, 1] / total[:, 0]).sum():.1f} times")
    (out / "speed.txt").write_text("\n".join(lines) + "\n", encoding="utf8")
    print("\n".join(lines[-1:]))


def verdict(folder):
    folder, which = Path(folder), particles()
    out = folder / "verdict"
    (out / "verdict.txt").unlink(missing_ok=True)
    three, less = {}, {}
    for f in folder.glob("**/hand*.npz"):
        d = np.load(f)
        for i, a, b in zip(d["which"], d["three"], d["less"]):
            assert i not in three, i
            three[int(i)], less[int(i)] = a, b
    print(len(three), "of", len(which), "control particles")
    missing = [i for i in range(len(which)) if i not in three]
    kinds = np.array([p["kind"] for p in which])
    for kind in dict.fromkeys(kinds):
        at = [i for i in np.flatnonzero(kinds == kind) if i in three]
        q = np.array([three[i] for i in at])
        old, new, more = q[:, 0], q[:, 1], q[:, 2]
        (cross, element), (cross2, element2) = compare(old, new), compare(new, more)
        worst = lambda v: "n {n} k {k} ratio {ratio} x {x} lost {lost}".format(**which[at[int(v.argmax())]])
        head = f"{kind}, {len(at)}"
        say(out, f"{head}: old and new, extinction and scattering", cross.max(), GATE["cross"], worst(cross))
        say(out, f"{head}: old and new, any element, any direction", element.max(), GATE["element"], worst(element))
        say(out, f"{head}: digits to spare, extinction and scattering", cross2.max(), GATE["cross"], worst(cross2))
        say(out, f"{head}: digits to spare, any element, any direction", element2.max(), GATE["element"], worst(element2))
        say(out, f"{head}: 0 and 180 from the angles beside them", ends(new).max(), GATE["end"], worst(ends(new)))
        say(out, f"{head}: straight on, optical theorem", new[:, 4].max(), GATE["forward"], worst(new[:, 4]))
        say(out, f"{head}: reciprocity", new[:, 3].max(), hybrid.GATES["reciprocity"], worst(new[:, 3]))
        say(out, f"{head}: reciprocity over the greater of 1e-6 and twice the old", (new[:, 3] / np.maximum(1e-6, 2 * old[:, 3])).max(), 1.0)
        clear = np.array([which[i]["k"] == 0 for i in at])
        if clear.any():
            say(out, f"{head}: energy, nothing absorbed", new[clear, 2].max(), hybrid.GATES["energy"], worst(np.where(clear, new[:, 2], 0)))
        print(f"    products that ended without their digits: in {(new[:, -1] > 0).sum()} particles, at most {new[:, -1].max():.0f}; with digits to spare in {(more[:, -1] > 0).sum()}")
        if kind not in ("region", "larger"):
            fewer = np.array([less[i] for i in at])
            print("    fewer digits kept (decides nothing), any element:", "; ".join(f"-{v}: {compare(more, fewer[:, j])[1].max():.0e}" for j, v in enumerate(LESS)))
    for f in sorted(folder.glob("*/verdict.txt")):
        if f.parent != out:
            for line in f.read_text(encoding="utf8").splitlines():
                print(line)
                with open(out / "verdict.txt", "a", encoding="utf8") as every:
                    every.write(line + "\n")
    lines = (out / "verdict.txt").read_text(encoding="utf8").splitlines()
    bad = [line for line in lines if "  ok " not in line]
    print(f"\n{len(lines)} checks of K1, {len(bad)} not passed, {len(missing)} particles without a result", *bad, sep="\n")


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
