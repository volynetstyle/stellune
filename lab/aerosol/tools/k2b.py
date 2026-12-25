"""K2, the second table and the last: K2.md, amendment 4. What does not stand here is taken from k2.py and far.py, which stay as they were frozen.

in CI, one after the other:
       k2b.py list                                                    what is wanted, and what it costs; nothing is computed
       k2b.py arithmetic <solver> <out>                               the level of 288 digits against exact fractions
       k2b.py reused <solver> <parts> <number> <of> <out>             stored particles once more by the program as it is now
       k2b.py plan <parts> <out>                                      what of the first run stands, and what is solved again
       k2b.py solve <solver> <plan> <stage> <number> <of> <out>       the stage `first` or `rest`, particle by particle, each checked at once
       k2b.py small <parts> <made> <aeronet folder> <out>             the small checks; `rest` waits for them
       k2b.py table <parts> <made> <table.npz>
       k2b.py verdict <parts> <made> <table.npz> <aeronet folder> <out>
<parts>: everything of the first run (CI 51614524843, 51669940475). <made>: everything of this one.
"""

import hashlib
import json
import re
import subprocess
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import far
import hybrid
import k1
import k2
import kernel
from hybrid import CHECKS, SHAPES
from k2 import ANGLES, BETWEEN, ENDS, EXACT, FINE, HIGH, IMAG, JOINT, LOW, MIDDLE, PLACES, REAL, RUNS, SMALL, TAIL, X, index
from kernel import BANDS, say

# how many of the larger sizes 98.5, 108.9, 120.4, 133.0, 147.0 ... are solved for all shapes; everywhere else the tail begins at 89.2 as it did
FURTHER = {(1.32, 0.0): 5, (1.32, 0.001): 3, (1.32, 0.003): 1, (1.36, 0.0): 4, (1.36, 0.001): 3, (1.40, 0.0): 3, (1.40, 0.001): 1, (1.44, 0.0): 3, (1.44, 0.001): 2, (1.48, 0.0): 1, (1.52, 0.0): 2, (1.56, 0.0): 1, (1.60, 0.0): 2}
LAST = 8  # sizes that the formula is made from, as in the first table
STEP = 12  # waves
RIGHT = dict(reciprocity=5e-7, energy=1e-6, forward=1e-10)  # a particle that has these is done; the gates of the first table stay what they were
STANDS = 1e-7  # reciprocity of a stored particle that had 32 digits in the elimination: what they leave is up to twice as much, and K1 asks for 1e-6
KEPT = {(64, 32): 48, (32, 32): 24}  # of those that stand with them, how many are held against 160 and 80
MINUTES = 240  # for one run of a particle
HOURS = 600  # of a thread, for all of it: every run of every particle, and the control; the small checks ask for it before the rest is started
SEED = "K2b"
NAMED = [(1.32, 0.0, 3.0, TAIL[5]), (1.32, 0.0, 1 / 3.0, TAIL[5]), (1.32, 0.0, 2.2, TAIL[8]), (1.60, 0.0, 2.2, TAIL[5])]
NAMED = [(n, k, float(min(SHAPES[:, 0], key=lambda s: abs(s - r))), float(x)) for n, k, r, x in NAMED]  # the longest, the flattest and the largest
REACH = 180  # digits lost up to which the control of 288 has all of its own; numbers made of doubles end at about 300
NEVER = 1e9
COST = {(32, 32): 3.0e-7, (64, 32): 4.9e-7, (64, 48): 7.5e-7, (96, 48): 1.25e-6, (160, 80): 2.9e-6, (224, 112): 5.7e-6, (288, 112): 8.5e-6}
START = time.perf_counter()


# what is wanted -----------------------------------------------------------------------------------------------------------------------


def further(n, k):
    return FURTHER.get((float(n), float(k)), 0)


def wanted():
    """Above x = 40: {(n, k, ratio, x): what it is for}."""
    of = {}

    def add(what, n, k, sizes, shapes=range(len(SHAPES))):
        for s in shapes:
            for x in sizes:
                of.setdefault((float(n), float(k), float(SHAPES[s, 0]), float(x)), []).append(what)

    for n in hybrid.REAL:
        for k in hybrid.IMAG:
            add("table", n, k, [*HIGH, *TAIL[: further(n, k)]])
    for n, k in PLACES:
        add("places", n, k, HIGH)
    for n, k in JOINT:
        add("half the step", n, k, [*BETWEEN[1], *BETWEEN[2][: further(n, k)]])
    for n, k in ENDS:
        c = further(n, k)
        add("beyond", n, k, TAIL[c : c + 1])
        add("beyond", n, k, TAIL[c + 1 : c + 4], SMALL)
    return of


def fresh(number):
    """One of the twenty new particles of the control: larger than the sixty, from where wrong ones begin."""
    for attempt in range(1000):
        b = hashlib.sha256(f"{SEED}|{number}|{attempt}".encode()).digest()
        u = [int.from_bytes(b[i : i + 6], "big") / 2**48 for i in range(0, 30, 6)]
        between = lambda lo, hi, v: lo * (hi / lo) ** v
        slim, x = between(1.05, 3.0, u[2]), between(66.0, float(TAIL[5]), u[3])
        if x > TAIL[2] and slim > 2.21:  # so large are only compact shapes solved, but at the least index
            continue
        k = 0.0 if u[1] < 0.25 else between(1e-4, 0.08, (u[1] - 0.25) / 0.75)
        p = round(1.32 + 0.28 * u[0], 4), float(f"{k:.3g}"), round(slim if u[4] < 0.5 else 1 / slim, 4), round(x, 4)
        if lost(p, tries(p)[0][0]) <= REACH:
            return p


def control():
    """The sixty and the ten of the first table, and the twenty new ones."""
    _, sixty, ten = k2.particles()
    plain = lambda q: [tuple(float(v) for v in p) for p in q]
    return plain(sixty), plain(ten), plain(fresh(i) for i in range(20))


# how it is solved ---------------------------------------------------------------------------------------------------------------------


def lost(p, more):
    return (k1.waves(p[0], p[2], p[3]) + more) * abs(np.log10(p[2]))


def digits(p, more):
    """Digits of the functions and of the elimination, with so many waves beyond K1's rule."""
    waves, gone = k1.waves(p[0], p[2], p[3]) + more, lost(p, more)
    if waves > 200 or gone >= 96:
        return 160, 80
    if gone >= 64:
        return 96, 48
    return (64, 48) if gone >= 28 or waves > 160 else (32, 32)


def above(level):
    """More digits than that."""
    return (160, 80) if level[1] < 80 else (224, 112)


def held_by(level, gone):
    """Digits of the control: more than those, and as many as it takes to have all of its own; beyond REACH there are none."""
    return (288, 112) if level[1] >= 80 and 140 <= gone <= REACH or level[0] > 160 else above(level)


def tries(p):
    """At most four runs of a particle, (waves beyond K1's rule, functions, elimination): by the rule; with twelve waves more; with more digits;
    with twelve waves more again. Above x = 89 the rule itself has twelve more."""
    first = STEP if p[3] > HIGH[-1] * 1.01 else 0
    one, two = (first, *digits(p, first)), (first + STEP, *digits(p, first + STEP))
    more = above(two[1:])
    return [one, two, (first + STEP, *more), (first + 2 * STEP, *more)]


def stored(p):
    """The run by the first table's rule."""
    return (0, *[(32, 32), (64, 32), (64, 48), (96, 48), (160, 80)][int(np.searchsorted([28, 45, 64, k2.SIXTIES], lost(p, 0), "right"))])


def cost(p, way, what="rule"):
    """Seconds of a thread."""
    return COST[way[1:]] * (k1.waves(p[0], p[2], p[3]) + way[0]) ** k2.POWER * (1.5 if what == "points x1.5" else 1)


def right(p, sums, light):
    """Every particle is asked this as soon as it is solved."""
    ext, sca, energy, odd, ahead = sums[:5]
    return bool(odd <= RIGHT["reciprocity"] and ahead <= RIGHT["forward"] and (p[1] > 0 or energy <= RIGHT["energy"]) and sca <= ext * (1 + 1e-6) and (light[0] > 0).all())


def passes(p, sums):
    """The gates of the first table."""
    return bool(sums[3] <= hybrid.GATES["reciprocity"] and sums[4] <= hybrid.GATES["forward"] and (p[1] > 0 or sums[2] <= hybrid.GATES["energy"]))


def looks(p):
    """Between the angles too, where the check of the angles needs it."""
    n, k, _, x = p
    return FINE if (n, k) in JOINT and x in [*HIGH, *TAIL[: further(n, k)]] else ANGLES


def run(program, p, way, work, threads=1, what="rule", angles=ANGLES):
    """One run: extinction, scattering, the three checks, seconds of a thread, functions that lack digits; the elements; those between the angles."""
    n, k, ratio, x = p
    more, functions, elimination = way
    w, extra, density = k1.waves(n, ratio, x) + more, 0, 1.1
    points = int(w * 1.1) + 10
    if what == "waves +2":  # and the points as they are
        extra, density = 2, (int(w * 1.1) + 0.5) / (w + 2)
    if what == "points x1.5":
        density, points = 1.65, int(w * 1.65) + 10
    if program == "made-up":
        return invented(p, way, what, angles)
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    shape, look, out = work / "shape.txt", work / "angles.txt", work / "out.txt"
    shape.write_text(f"{ratio!r} 1.0\n")
    look.write_text("\n".join(repr(float(v)) for v in angles))
    out.unlink(missing_ok=True)
    level = [32, 64, 96, 160, 224, 288].index(functions)
    up = lambda i: 0 if level >= i else NEVER
    kept, noise = (20 + 0.36 * lost(p, more) + k1.SPARE, k1.LOSS) if what == "digits" else (0, 12)
    ask = [program, repr(n), repr(k), shape, repr(x), look, out, threads, more + extra, repr(density)]
    ask += [up(1), 0, up(2), kept, 0 if elimination >= 48 else NEVER, up(3), 0 if elimination >= 80 else NEVER, noise, up(4), up(5)]
    start = time.perf_counter()
    said = subprocess.run([str(v) for v in ask], check=True, capture_output=True, text=True, timeout=60 * MINUTES).stderr
    took = (time.perf_counter() - start) * threads
    seen = {a: int(b) for a, b in re.findall(r"(waves|points|of|short) (\d+)", said)}
    asked = dict(waves=w + extra, points=points, of=functions)
    if any(seen[a] != b for a, b in asked.items()):
        raise ValueError(f"asked {asked}, done {seen}")
    _, ext, sca, checks, m = hybrid.read(out)
    return parted([ext[0], sca[0], *(checks[c][0] for c in CHECKS), took, seen["short"]], m[0], angles)


def parted(sums, m, angles):
    middle = np.full((6, MIDDLE.size), np.nan)
    if angles is FINE:
        middle, m = m[:, 1::2], m[:, ::2]
    return np.array(sums, float), m, middle


def invented(p, way, what, angles):
    """No solver: light that is made up, to try the rest of this file before anything is solved."""
    n, k, ratio, x = p
    area, ext, light = far.outside(x, n, k, ((ratio, 1.0),))
    light = area * light * (1 + 0.2 * np.exp(-2 * k * x))
    sca = np.trapezoid(light[0] * np.sin(np.radians(ANGLES)), np.radians(ANGLES)) / 2
    at = int(hashlib.sha256(repr((p, way)).encode()).hexdigest(), 16) % 10  # some need more than one try
    light = np.array([np.interp(angles, ANGLES, v) for v in light])
    return parted([max(ext, sca), sca, 0.0, 1e-4 if at < 3 and what == "rule" else 1e-8, 1e-14, cost(p, way, what), 0], light, angles)


# the first run's particles ------------------------------------------------------------------------------------------------------------


def plan(parts, out):
    """What is solved again, and from which of the four tries on; and some of those that stand, to be held against more digits."""
    got, _ = k2.gathered(parts)
    sixty, ten, _ = control()
    again, wrong, few, dark = [], [], {level: [] for level in KEPT}, 0
    for p in dict.fromkeys([*wanted(), *sixty, *ten]):
        if (p, "rule") not in got:
            continue
        sums, light, middle = got[p, "rule"]
        level = stored(p)[1:]
        if right(p, sums, light) and (level not in few or sums[3] <= STANDS):
            if looks(p) is ANGLES or middle is not None:
                if level in few and (p, "digits") not in got:
                    few[level].append(p)
                continue
            dark += 1  # it was a reference of the tail, and has no light between the angles
        again.append([p, int(tries(p)[0] == stored(p))])
        if not passes(p, sums):
            wrong.append(p)
    drawn = lambda p: hashlib.sha256(f"{SEED}|kept|{'|'.join(f'{v:g}' for v in p)}".encode()).hexdigest()
    kept = [p for level, count in KEPT.items() for p in sorted(few[level], key=drawn)[:count]]
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    Path(out).write_text(json.dumps(dict(again=again, wrong=wrong, kept=kept)))
    print(f"{len(got)} runs are there; {len(again)} particles are solved again, {len(wrong)} of them were wrong and {dark} only have no light between the angles; of those that stand", *(f"{len(v)} had {level[0]} digits in the functions and {level[1]} in the elimination" for level, v in few.items()))


def tasks(planned):
    """[(stage, particle, the first of its tries, or None where the stored run stands; the runs of the control after it, the way they stand on)]"""
    again = {tuple(p): start for p, start in planned["again"]}
    kept = [tuple(p) for p in planned["kept"]]
    sixty, ten, new = control()
    before = {tuple(map(float, p)) for p in k2.particles()[0]} | {*sixty, *ten}
    undecided = [p for p in ten if p[3] > HIGH[-1] * 1.01]  # five, 3 : 1 at x = 98.5: their control of 224 digits lacked digits itself
    out = []
    for p in dict.fromkeys([*wanted(), *sixty, *ten, *new, *NAMED]):
        early = p in again or p in new or p in NAMED or p[0] == 1.32
        if p not in before or p in again:
            runs = RUNS[1:] if p in (*sixty, *ten, *new) else ()
            out.append(("first" if early else "rest", p, again.get(p, 0), runs, None))
        elif p in undecided:
            out.append(("rest", p, None, ("digits",), stored(p)))
    out += [("first", p, None, ("digits",), stored(p)) for p in kept]
    out += [("rest", p, None, (r,), None) for p in NAMED for r in RUNS[1:]]  # their way is known when `first` is done
    return out


def guess(task):
    stage, p, start, runs, way = task
    way = way or tries(p)[start or 0]
    out = 0.0 if start is None else cost(p, way) * (1.6 if p[1] < 0.003 and p[0] > 1.42 else 1.1)
    return out + sum(cost(p, (way[0], *held_by(way[1:], lost(p, way[0]))) if r == "digits" else way, r) for r in runs) + 0.3


def dealt(stage, planned, of):
    """By cost, the dearest first, each to the machine that has the least; the same on every machine."""
    load, held = np.zeros(of), [[] for _ in range(of)]
    for t in sorted((t for t in tasks(planned) if t[0] == stage), key=lambda t: (-guess(t), t[1], t[3])):
        h = int(load.argmin())
        load[h] += guess(t)
        held[h].append(t)
    return held, load


def name(p, runs):
    return hashlib.sha256(json.dumps([p, list(runs)]).encode()).hexdigest()[:16]


def one(program, task, ways, out, threads):
    """A particle, checked as soon as it is solved and solved again with more until it is right, at most four times. Then its control."""
    _, p, start, runs, way = task
    work = Path(out) / "work" / str(threading.get_ident())
    seen, got, moved, last = [], [], [np.nan, np.nan], None
    if start is not None:
        for a, way in list(enumerate(tries(p)))[start:]:
            now = run(program, p, way, work, threads, angles=looks(p))
            seen.append([a, *way, *now[0]])
            moved = k2.change(now, last) if last else moved
            last = now
            if right(p, *now[:2]):
                break
        got.append(("rule", last))
    way = way or tuple(ways[name(p, ())])
    for r in runs:
        # the rule's points and waves, with one thing changed
        got.append((r, run(program, p, (way[0], *held_by(way[1:], lost(p, way[0]))) if r == "digits" else way, work, threads, r)))
    np.savez_compressed(Path(out) / f"{name(p, runs)}.npz", particle=p, seen=np.array(seen).reshape(-1, 11), moved=moved, way=way, runs=[r for r, _ in got], sums=[q[0] for _, q in got], matrix=[q[1] for _, q in got], middle=[q[2] for r, q in got if r == "rule" and np.isfinite(q[2]).all()])
    return sum(q[0][5] for _, q in got) + sum(s[9] for s in seen[:-1])


def solve(program, path, stage, number, of, out):
    """One machine's part. Large particles have all four threads, one after the other; of small ones four at a time have one thread each.
    What fails or takes too long leaves its place empty, with the reason, and the others go on; then the job fails."""
    folder = Path(path)
    planned = json.loads((folder / "plan.json").read_text())
    ways = json.loads((folder / "ways.json").read_text()) if stage == "rest" else {}
    mine = dealt(stage, planned, int(of))[0][int(number)]
    Path(out).mkdir(parents=True, exist_ok=True)
    why, took = [], []

    def hand(task, threads):
        try:
            took.append(one(program, task, ways, out, threads))
        except Exception as e:
            why.append(f"{task[1]} {task[3]}: {type(e).__name__} {str(e)[-300:]}")

    large = [t for t in mine if guess(t) > 200]
    for t in large:
        hand(t, 4)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda t: hand(t, 1), [t for t in mine if guess(t) <= 200]))
    print(len(took), "particles;", len(why), "without a result", *why, sep="\n")
    print(f"{sum(took) / 3600:.2f} hours of a thread, {sum(map(guess, mine)) / 3600:.2f} by the estimate, {(time.perf_counter() - START) / 60:.0f} min by the clock")
    sys.exit(bool(why))


def listed():
    of, (sixty, ten, new) = wanted(), control()
    before = {tuple(map(float, p)) for p in k2.particles()[0]} | {*sixty, *ten}
    count = {}
    for v in of.values():
        for w in v:
            count[w] = count.get(w, 0) + 1
    print("above x = 40:", count, "together", len(of), "; of the first run", sum(p in before for p in of), ", new", sum(p not in before for p in of))
    print("the twenty new ones of the control:", *(f"  {index(n, k)} {r:.3f} : 1, x {x:.1f}: {k1.waves(n, r, x)} waves, {k1.lost(n, r, x):.0f} lost; {tries((n, k, r, x))[0]}" for n, k, r, x in new), sep="\n")
    print("the four largest:", *(f"  {index(n, k)} {r:.3f} : 1, x {x:.1f}: {k1.waves(n, r, x)} waves, {k1.lost(n, r, x):.0f} lost; {tries((n, k, r, x))[0]}" for n, k, r, x in NAMED), sep="\n")
    planned = dict(again=[], kept=[])
    for stage in ("first", "rest"):
        mine = [t for t in tasks(planned) if t[0] == stage]
        print(f"{stage}: {len(mine)} new tasks, {sum(map(guess, mine)) / 3600:.1f} hours of a thread by the estimate, the dearest {max(map(guess, mine)) / 3600:.1f}")
    many = [p for p in of if lost(p, tries(p)[0][0]) > REACH]
    print(f"{len(many)} of them lose more than {REACH} digits, the most {max(lost(p, 0) for p in many):.0f}: no control can have all of its digits there. The smallest is x = {min(p[3] for p in many):.1f}; indices", *sorted({index(p[0], p[1]) for p in many}))
    print("SHA-256 of the list", listing())


def listing():
    return hashlib.sha256(json.dumps([sorted(wanted()), *control(), NAMED]).encode()).hexdigest()


# the small jobs -----------------------------------------------------------------------------------------------------------------------


def arithmetic(program, out, count="2000"):
    """As k2.digits, for eighteen doubles."""
    from fractions import Fraction

    k2.GATES["eighteens"], k2.LIMBS["eighteens"] = 1e-275, 18
    exact = lambda words: sum((Fraction(k2.struct.unpack(">d", bytes.fromhex(q))[0]) for q in words), Fraction(0))
    text = subprocess.run([program, "trial18", count], check=True, capture_output=True, text=True).stdout
    worst, short = {}, 0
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
                    key, off = "products of 18 doubles, over what is asked", abs(exact(r[(i * 12 + j) * 7 :][:7]) - whole) * 2**keep / abs(whole)
                    worst[key] = max(worst.get(key, Fraction(0)), off)
        else:
            a, b, r = (exact(w[i : i + 18]) for i in range(0, len(w), 18))
            off = dict(sum=lambda: abs(a + b - r) / max(abs(a), abs(b)), product=lambda: abs(a * b - r) / abs(a * b), inverse=lambda: abs(a * r - 1), root=lambda: abs(r * r - a * a) / (a * a))[what]()
            worst[f"{level}, {what}"] = max(worst.get(f"{level}, {what}", Fraction(0)), off)
    assert len(worst) == 5, sorted(worst)
    for key, v in worst.items():
        say(out, f"new: arithmetic: {key}", float(v) if v > Fraction(1, 10**300) else 0.0, 8 if "products" in key else 1e-275)
    say(out, "new: arithmetic: products of 18 that ended without their digits", short, 0)


def reused(program, parts, number, of, out):
    """Stored particles once more, by the first table's rule, with the program as it is now and four threads instead of one: every number must
    be the same."""
    got, _ = k2.gathered(parts)
    order = sorted((p for p in k2.particles()[0]), key=lambda p: hashlib.sha256(f"{SEED}|again|{'|'.join(f'{v:g}' for v in p)}".encode()).hexdigest())
    alike = []
    for p in order[:96][int(number) :: int(of)]:
        now = run(program, p, stored(p), Path(out) / "work", 4, angles=FINE if (p[0], p[1]) in JOINT and p[3] in HIGH else ANGLES)
        then = got[p, "rule"]
        alike.append([list(p), bool(np.array_equal(now[0][:5], then[0][:5]) and now[0][6] == then[0][6] and np.array_equal(now[1], then[1]))])
    (Path(out) / f"reused{number}.json").write_text(json.dumps(alike))
    print(len(alike), "stored particles once more,", sum(v for _, v in alike), "with the same numbers")


# table and verdict --------------------------------------------------------------------------------------------------------------------


def everything(parts, made):
    """{(particle, run): (sums, elements, elements between the angles)} of both runs; the tries of what was solved here; the plan; the hours of a
    thread that it took. The runs of a particle that was solved again are not taken from the first run, none of them."""
    got, _ = k2.gathered(parts)
    planned = json.loads(next(Path(made).glob("**/plan.json")).read_text())
    again = {tuple(p) for p, _ in planned["again"]}
    got = {key: v for key, v in got.items() if key[0] not in again}
    done, ways, seconds = {}, {}, 0.0
    for f in sorted(Path(made).glob("**/" + "[0-9a-f]" * 16 + ".npz")):
        d = dict(np.load(f))
        p = tuple(d["particle"].tolist())
        for i, r in enumerate(d["runs"].tolist()):
            assert (p, r) not in done, (p, r)
            done[p, r] = d["sums"][i], d["matrix"][i], d["middle"][0] if r == "rule" and len(d["middle"]) else None
            seconds += d["sums"][i][5] if r != "rule" else 0.0
        seconds += d["seen"][:, 9].sum()
        if len(d["seen"]):
            ways[p] = d["seen"], d["moved"], d["way"].tolist()
    for key in done:
        assert key not in got or key[1] == "digits", key  # only the control of the five that lacked digits is replaced
    return got | done, ways, planned, seconds / 3600


def missing(got, planned, stages=("first", "rest")):
    out = []
    for stage, p, start, runs, _ in tasks(planned):
        if stage in stages:
            out += [f"{p} {r}" for r in ((("rule",) if start is not None else ()) + tuple(runs)) if (p, r) not in got]
    return out + [f"{p} between the angles" for p in wanted() if looks(p) is FINE and (p, "rule") in got and got[p, "rule"][2] is None]


def curve(p):
    """The light halfway between the angles, as sasktran2 takes it there: a curve through the angles, in their cosine (PCHIP)."""
    cos, half = np.cos(np.radians(ANGLES)), np.cos(np.radians(MIDDLE))
    return PchipInterpolator(cos[::-1], p[..., ::-1], axis=-1)(half[::-1])[..., ::-1]


def column(job):
    """Above x = 40 at one real index. [imaginary index, size, ...] at the old indices and at the finer ones, and by which formula each size of the
    tail is filled. Every larger size takes the formula from the eight sizes before it; where it was solved it is exact, and between the
    indices stands the formula with a cubic, in the root of k, of what it leaves at those that were solved."""
    got, n, which, between = job
    from truth import four

    shapes, old = SHAPES[list(which)], hybrid.IMAG
    known = k2.solved(got, n, which)
    rows = far.finer(HIGH, *known, n, old, [], IMAG, shapes) if between else None
    deepest, sizes, exact, make = max(further(n, k) for k in old), list(HIGH), [], None
    for a, x in enumerate(TAIL):
        if a <= deepest:
            make = far.formula(np.array(sizes[-LAST:]), known[2][:, -LAST:], n, old, shapes)
        there = far.stack([[make(k, x)] for k in old])
        left = [np.zeros_like(v) for v in there]
        for j, k in enumerate(old):
            if further(n, k) > a:
                for q, v, e in zip(left, there, k2.mixed(got, n, float(k), [x], which)):
                    q[j] = e - v[j]
        known = [np.concatenate([v, t + q], 1) for v, t, q in zip(known, there, left)]
        sizes.append(float(x))
        if between:
            fine = far.stack([[make(k, x)] for k in IMAG])
            for i, k in enumerate(IMAG):
                for b, w in four(np.sqrt(old), np.sqrt(k)):
                    for q, v in zip(fine, left):
                        q[i] += w * v[b]
            rows = [np.concatenate([v, f], 1) for v, f in zip(rows, fine)]
    return known, rows


def part(got, n):
    """Only what one real index needs, for another process."""
    return {key: v for key, v in got.items() if key[0][0] == n and key[1] == "rule"}


def table(parts, made, path):
    from truth import four

    got, _, planned, _ = everything(parts, made)
    low = k2.lows(parts)
    empty = missing(got, planned) + [str(key) for key, v in low.items() if v is None]
    if empty:
        sys.exit("not complete: " + "; ".join(empty[:20]))
    shape = REAL.size, IMAG.size, X.size
    ext, sca, matrix = np.zeros(shape), np.zeros(shape), np.zeros((*shape, 6, ANGLES.size))
    for i, n in enumerate(REAL.tolist()):
        for j, k in enumerate(IMAG.tolist()):
            d = low["table", n, k]
            m = d["matrix"][..., ::2] if d["matrix"].shape[-1] == FINE.size else d["matrix"]
            ext[i, j, : LOW.size], sca[i, j, : LOW.size], matrix[i, j, : LOW.size] = d["ext"], d["sca"], m
    with ProcessPoolExecutor(4) as pool:
        high = [rows for _, rows in pool.map(column, [(part(got, float(n)), float(n), range(len(SHAPES)), True) for n in hybrid.REAL])]
    for i, n in enumerate(REAL):
        for b, w in four(hybrid.REAL, n):
            for q, v in zip((ext, sca, matrix), high[b]):
                q[i, :, LOW.size :] += w * v
    assert (matrix[:, :, :, 0] > 0).all() and (sca <= ext * 1.02).all()
    sha = lambda f: hashlib.sha256((Path(__file__).resolve().parents[1] / f).read_bytes()).hexdigest()
    solved = np.array([[EXACT + further(n, k) for k in hybrid.IMAG] for n in hybrid.REAL])
    np.savez(path, real=REAL, imag=IMAG, x=X, exact=EXACT, solved=solved, angles=ANGLES, ext=ext, sca=sca, matrix=matrix.astype(np.float32), cubic=True, solver=sha("tmatrix-fast.rs"), formula=sha("far.py"))
    print(f"{path}: {shape[0]} x {shape[1]} indices, {shape[2]} sizes, exact up to {X[EXACT - 1]:.1f} everywhere and to {X[solved.max() - 1]:.1f} at the most; the solver is", sha("tmatrix-fast.rs"))


def checks_of(out, title, rows):
    """[(k, the three checks, what it is)] against the gates of the first table."""
    for c, check in enumerate(CHECKS):
        seen = [(v[c], where) for k, v, where in rows if check != "energy" or k == 0]
        if seen:
            say(out, f"{title}, {len(seen)}: {check}", max(seen)[0], hybrid.GATES[check], max(seen)[1])


def held(out, title, got, group, runs=RUNS[1:]):
    """The control: each thing changed by itself, with K1's gates."""
    for r in runs:
        d = r == "digits"
        moved = np.array([k2.change(got[p, r], got[p, "rule"]) if d else k2.change(got[p, "rule"], got[p, r]) for p in group])
        open_ = np.array([d and got[p, r][0][6] > 0 for p in group])
        for i, what in enumerate(("extinction and scattering", "any element, any direction")):
            gate = list((k1.GATE if d else k1.CUT).values())[i]
            text = f"{title}: {r}, {what}"
            if (~open_).any():
                at = int(np.where(open_, 0, moved[:, i]).argmax())
                say(out, text, moved[at, i], gate, "n {} k {} ratio {:.4g} x {:.4g}".format(*group[at]) + f" lost {lost(group[at], 0):.0f}")
            if open_.any():
                k1.tell(out, text, moved[open_, i].max(), gate, f"{open_.sum()} particles, the control lacks digits itself")


def light(out, head, near, exact, angles=ANGLES):
    """Of all days and wavelengths: the mean over any ring, and any direction."""
    off = near / exact - 1
    say(out, f"{head}: P11 in every ring", np.abs(kernel.ring(angles, np.log1p(off))).max(), 5e-3)
    say(out, f"{head}: P11 in any direction", np.abs(off).max(), 2e-2, f"at {angles[np.abs(off).max((0, 1)).argmax()]:g} deg")


def tail(out, got, n, k, ours, few, day, light_):
    """The table's tail against solutions that it does not use. ours: extinction, scattering, elements of the table at the first size; few: of the
    compact shapes, by the same scheme; light_: the table's P11 at this index, every size."""
    c = further(n, k)
    larger, end = TAIL[c + 1 : c + 4], EXACT + c
    j = int(np.abs(hybrid.IMAG - k).argmin())
    compact = [v[j, HIGH.size + c + 1 : HIGH.size + c + 4] for v in few]
    near = [np.concatenate([a, b]) for a, b in zip(ours, compact)]
    exact = [np.concatenate(v) for v in zip(k2.mixed(got, n, k, TAIL[c : c + 1]), k2.mixed(got, n, k, larger, SMALL))]
    ext, sca, p11 = k2.off(near, exact)
    rings = kernel.ring(ANGLES, np.log1p(p11))
    head = f"tail {index(n, k)}"
    say(out, f"{head}: extinction", np.abs(ext).max(), 1e-2)
    say(out, f"{head}: scattering", np.abs(sca).max(), 2e-2)
    say(out, f"{head}: P11 in every ring", np.abs(rings).max(), 0.1)
    for x, r, o in zip((TAIL[c], *larger), rings, p11):
        print(f"    x {x:.1f} by ring, %:", " ".join(f"{100 * v:+6.1f}" for v in r), f"  largest in a direction {100 * np.abs(o).max():.0f} % at {ANGLES[np.abs(o).argmax()]:g} deg")
    share = day[:, :, end:] @ light_[end:] / (day @ light_)  # [band, day, angle]
    made_of = share * np.abs(p11).max(0)
    q = np.unravel_index(made_of.argmax(), made_of.shape)
    say(out, f"{head}: DECIDES: share of the light x error, any direction", made_of.max(), 1e-2, f"{BANDS[q[0]]} nm, {ANGLES[q[2]]:g} deg: {100 * share[q]:.1f} % of the light, {100 * np.abs(p11).max(0)[q[2]]:.0f} % off; it begins at {X[end - 1]:.1f}")


def told(out, planned, ways):
    """How the tries went; decides nothing."""
    count, spent, beyond = np.zeros(5, int), 0.0, []
    for p, (seen, moved, _) in ways.items():
        count[int(seen[-1, 0])] += 1
        spent += seen[:, 9].sum()
        if not (seen[-1, 7] <= RIGHT["reciprocity"]):
            beyond.append((seen[-1, 7], p, moved))
    print(f"    solved here: {len(ways)} particles; done by the first, second, third, fourth try: {count[:4].tolist()}; {spent / 3600:.0f} hours of a thread without the control")
    print(f"    {len(beyond)} end beyond {RIGHT['reciprocity']:.0e} in the reciprocity:", *(f"        {p} {v:.1e}; the last try moved extinction and scattering by {m[0]:.1e}, any element by {m[1]:.1e}" for v, p, m in sorted(beyond, reverse=True)[:20]), sep="\n")


def new_lines(out, got, planned, ways, folder):
    """What amendment 4 adds to the 102 checks."""
    alike = [v for f in sorted(Path(folder).glob("**/reused*.json")) for _, v in json.loads(f.read_text())]
    say(out, f"new: stored particles once more, 4 threads, {len(alike)}: with other numbers", sum(not v for v in alike) if len(alike) == 96 else np.nan, 0)
    first = [tuple(p) for p in planned["wrong"]]
    checks_of(out, "new: wrong in the first table, solved again", [(p[1], got[p, "rule"][0][2:5], f"n {p[0]} k {p[1]} ratio {p[2]:.4g} x {p[3]}") for p in first])
    _, _, new = control()
    checks_of(out, "new: the twenty new ones, all runs", [(p[1], got[p, r][0][2:5], f"{r}: n {p[0]} k {p[1]} ratio {p[2]:.4g} x {p[3]}") for p in new for r in RUNS])
    held(out, "new: the twenty new ones", got, new)
    held(out, f"new: {len(planned['kept'])} that stand from the first run", got, [tuple(p) for p in planned["kept"]], ("digits",))
    told(out, planned, ways)


def end(out, title, folder=None):
    """What was said, and the word on it."""
    lines = (Path(out) / "verdict.txt").read_text(encoding="utf8").splitlines()
    undecided = [line for line in lines if "  UNDECIDED " in line]
    failed = [line for line in lines if "  ok " not in line and "  UNDECIDED " not in line]
    added = sum(line.startswith("new: ") for line in lines)
    print(f"\n{len(lines) - added} checks, and {added} more; {len(failed)} failed, {len(undecided)} undecided", *failed, *undecided, sep="\n")
    print(f"\n{title}:", "NOT PASSED" if failed else "NO RESULT, a control lacks its digits" if undecided else "PASSED")


def opened(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "verdict.txt").unlink(missing_ok=True)
    return out


def small(parts, made, aeronet_folder, out):
    """Before anything else is solved: the digits, the light between the angles, the tail at 1.32 + 0i. And the ways of the four largest, for
    their control."""
    out = opened(out)
    got, ways, planned, hours = everything(parts, made)
    low = k2.lows(parts)
    empty = missing(got, planned, ("first",))
    if empty:
        return print("\nSMALL CHECKS: NO RESULT, not complete", *empty[:20], sep="\n    ")
    (out / "ways.json").write_text(json.dumps({name(p, ()): ways[p][2] for p in NAMED}))
    (out / "plan.json").write_text(json.dumps(planned))
    print("1. the digits")
    new_lines(out, got, planned, ways, made)
    first, rest = (sum(guess(t) for t in tasks(planned) if t[0] == stage) for stage in ("first", "rest"))
    say(out, "new: hours of a thread, spent and still to come by the same measure", hours * (1 + rest / first), HOURS, f"{hours:.0f} so far, {first / 3600:.0f} by the estimate, which gives {rest / 3600:.0f} to the rest")

    (day,), _ = k2.weights([X], aeronet_folder)
    print("\n2. between the angles, the sizes up to 89")
    for n, k in JOINT:
        d = low["table", n, k]["matrix"][:, 0]
        near = np.concatenate([d[:, ::2], k2.mixed(got, n, k, HIGH)[2][:, 0]])
        exact = np.concatenate([d[:, 1::2], k2.mixed(got, n, k, HIGH, at=2)[2][:, 0]])
        light(out, f"angles {index(n, k)}", curve(day[:, :, :EXACT] @ near), day[:, :, :EXACT] @ exact, MIDDLE)

    print("\n3. the tail at 1.32 + 0i")
    n, k = 1.32, 0.0
    known, few = (column((got, n, which, False))[0] for which in (range(len(SHAPES)), SMALL))
    c = HIGH.size + further(n, k)
    ours = [v[0, c : c + 1] for v in known]
    tail(out, got, n, k, ours, few, day, np.concatenate([low["table", n, k]["matrix"][:, 0], known[2][0, :, 0]]))
    end(out, "SMALL CHECKS")


def verdict(parts, made, path, aeronet_folder, out):
    import truth

    out = opened(out)
    got, ways, planned, hours = everything(parts, made)
    low = k2.lows(parts)
    sixty, ten, new = control()
    folder = Path(made)
    lines = [line for f in sorted(folder.glob("**/verdict.txt")) if "small-checks" not in str(f) and f.parent != out for line in f.read_text(encoding="utf8").splitlines()]
    of = wanted()
    empty = missing(got, planned) + [f"up to x = 40: {key}" for key, v in low.items() if v is None]
    empty += [f"{p} {r}" for q, runs in ((of, RUNS[:1]), ((*sixty, *ten, *new, *NAMED), RUNS)) for p in q for r in runs if (p, r) not in got]
    for title, count in (k2.PARTS | {"new: arithmetic": 6}).items():
        if sum(line.startswith(title) for line in lines) != count:
            empty.append(f"{title}: {sum(line.startswith(title) for line in lines)} lines of {count}")
    alike = [q for f in sorted(folder.glob("**/same*.json")) for q in zip(*json.loads(f.read_text()))]
    if sorted(i for i, _ in alike) != list(range(len(k1.particles()))):
        empty.append(f"byte for byte: {len(alike)} particles of {len(k1.particles())}")
    print(f"{len(of)} particles above x = 40, {len(low)} mixtures up to it; {len(empty)} without a result", *empty[:50], sep="\n    ")
    if empty:
        return print("\nK2: NO RESULT, not complete")
    (out / "verdict.txt").write_text("".join(f"{line}\n" for line in lines), encoding="utf8")
    print(*lines, sep="\n")
    say(out, f"by the rule the new levels are not taken: of {len(alike)} files, changed", sum(not v for _, v in alike), 0)

    # every exact particle
    for what in ("table", "half the step", "places"):
        checks_of(out, f"x up to 40, {what}", [(k, [v[c].max() for c in CHECKS], f"n {n} k {k}") for (w, n, k), v in low.items() if w == what])
    said = lambda p, r="rule": (p[1], got[p, r][0][2:5], f"{r}: n {p[0]} k {p[1]} ratio {p[2]:.4g} x {p[3]}")
    for what in ("table", "half the step", "places", "beyond"):
        checks_of(out, f"x above 40, {what}", [said(p) for p in of if what in of[p]])
    checks_of(out, "the control, all runs", [said(p, r) for p in (*sixty, *ten) for r in RUNS])
    every = [(float(n), float(k)) for n in hybrid.REAL for k in hybrid.IMAG]
    straight = [hybrid.straight(v["matrix"]) for v in low.values()] + [hybrid.straight(k2.mixed(got, *at, [*HIGH, *TAIL[: further(*at)]])[2]) for at in [*every, *PLACES]]
    say(out, "every mixture: straight on and back, off symmetry over P11", max(straight), 1e-4)

    # the solver's control
    held(out, "control, sixty", got, sixty)
    held(out, "control, the ten that lose most", got, ten, RUNS[2:])
    held(out, "control, the ten that lose most", got, [p for p in ten if p[3] < HIGH[-1] * 1.01], ("digits",))
    held(out, "control, the five that were undecided", got, [p for p in ten if p[3] > HIGH[-1] * 1.01], ("digits",))

    # the light of the days
    t = truth.Spheroids(path)
    assert np.allclose(np.exp(t.lnx), X) and t.matrix.shape[:3] == (REAL.size, IMAG.size, X.size)
    both = np.sort(np.concatenate([X, *BETWEEN]))
    (day, half), at = k2.weights([X, both], aeronet_folder)
    assert tuple(k2.cells(at)) == k2.CELLS
    print(day.shape[1], "days")
    place = lambda n, k: (int(np.abs(REAL - n).argmin()), int(np.abs(IMAG - k).argmin()))
    reals = list(dict.fromkeys(n for n, _ in ENDS))
    with ProcessPoolExecutor(4) as pool:
        few = dict(zip(reals, (known for known, _ in pool.map(column, [(part(got, n), n, SMALL, False) for n in reals]))))
        beyond = {q: pool.submit(halves, (part(got, q[0]), *q)) for q in JOINT}
        for n, k in ENDS:
            a, b = place(n, k)
            c = EXACT + further(n, k)
            tail(out, got, n, k, [v[a, b, c : c + 1].astype(float) for v in (t.ext, t.sca, t.matrix)], few[n], day, t.matrix[a, b, :, 0].astype(float))
        beyond = {q: v.result() for q, v in beyond.items()}
    for n, k in PLACES:
        near = sum(w * t.matrix[a, b, :, 0].astype(float) for a, b, w in t.nodes(complex(n, -k)))
        exact = np.concatenate([low["places", n, k]["matrix"][:, 0], k2.mixed(got, n, k, HIGH)[2][:, 0], near[EXACT:]])
        light(out, f"between the nodes {index(n, k)}", day @ near, day @ exact)
    order, other = np.argsort(np.concatenate([X, *BETWEEN])), k2.between_angles()
    for n, k in JOINT:
        a, b = place(n, k)
        c = further(n, k)
        own = t.matrix[a, b, :, 0].astype(float)
        fine = np.concatenate([own, low["half the step", n, k]["matrix"][:, 0], k2.mixed(got, n, k, [*BETWEEN[1], *BETWEEN[2][:c]])[2][:, 0], beyond[n, k]])[order]
        light(out, f"step of size {index(n, k)}", day @ own, half @ fine)
        rest = []
        for x, p in zip(TAIL[c:], own[EXACT + c :]):  # above the exact sizes: what does not go through is worked out there, the rest lies on a cubic
            ask = float(x), float(n), float(k), tuple(tuple(map(float, s)) for s in SHAPES)
            (area, _, here), (_, _, there) = far.outside(*ask), other.outside(*ask)
            through = p / area - here[0]
            rest.append(area * (there[0] + [sum(w * through[i] for i, w in truth.four(ANGLES, v)) for v in MIDDLE]))
        exact = np.concatenate([low["table", n, k]["matrix"][:, 0, 1::2], k2.mixed(got, n, k, [*HIGH, *TAIL[:c]], at=2)[2][:, 0], rest])
        light(out, f"angles {index(n, k)}", curve(day @ own), day @ exact, MIDDLE)

    print("\nwhat amendment 4 adds")
    new_lines(out, got, planned, ways, made)
    checks_of(out, "new: the four largest, all runs", [said(p, r) for p in NAMED for r in RUNS])
    held(out, "new: the four largest", got, NAMED, RUNS[2:])
    held(out, "new: the one of them that loses the least", got, [p for p in NAMED if lost(p, 2 * STEP) <= REACH], ("digits",))
    print("    beside the verdict, for no control has all of its digits where more than about 200 are lost: what more digits change of the four largest")
    for p in NAMED:
        cross, element = k2.change(got[p, "digits"], got[p, "rule"])
        print(f"        n {p[0]} k {p[1]} ratio {p[2]:.4g} x {p[3]:.4g}, {lost(p, 0):.0f} lost: extinction and scattering {cross:.1e}, any element {element:.1e}; functions that lack digits: by the rule {got[p, 'rule'][0][6]:.0f}, in the control {got[p, 'digits'][0][6]:.0f}")
    print(f"    {hours:.0f} hours of a thread, of {HOURS}")
    end(out, "K2")


def halves(job):
    """At one of the four indices, the light halfway between the larger sizes that were not solved, each by the formula that fills the next size."""
    got, n, k = job
    c, known = further(n, k), column((got, n, range(len(SHAPES)), False))[0]
    deepest, out = max(further(n, q) for q in hybrid.IMAG), []
    for i in range(c, BETWEEN[2].size):
        deep = HIGH.size + min(i, deepest)
        make = far.formula(np.concatenate([HIGH, TAIL])[:deep][-LAST:], known[2][:, :deep][:, -LAST:], n, hybrid.IMAG, SHAPES)
        out.append(make(k, float(BETWEEN[2][i]))[2][0])
    return np.array(out)


if __name__ == "__main__":
    dict(list=listed, arithmetic=arithmetic, reused=reused, plan=plan, solve=solve, small=small, table=table, verdict=verdict)[sys.argv[1]](*sys.argv[2:])
