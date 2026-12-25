"""K2, before the second table: how the light of large particles settles with more waves, and with more digits where the shape is nearly a
sphere or very large. Every particle was seen before or has an index that no table and no reference has above x = 40. It decides nothing.

usage: more.py names                          all jobs, as JSON
       more.py one <solver> <name> <out>      the ways of one job, one after the other, each by all threads of the machine
       more.py largest <folder>               the two largest, solved with 160 and with 224 digits on different machines
       more.py shared <accepted> <new> <out>  one thread and four, the accepted program and the new one: byte for byte
"""

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path("lab/aerosol").resolve()), str(Path("lab/aerosol/tools").resolve()), str(Path(__file__).resolve().parent)]
import hybrid
import k1
import k2
from hybrid import CHECKS
from probe import NEVER, ask, shape

SIZES = [float(v) for v in k2.steps(0.1 * np.arange(54, 72))]
size = lambda v: min(SIZES, key=lambda s: abs(s - v))
at = lambda n, k, ratio, x: (n, k, shape(ratio), size(x))
near = lambda n, ratio, x: (n, 0.0, ratio, size(x))  # nearly a sphere: no shape of the table, but the control draws such
WAVES = lambda functions, elimination, *more: [(functions, elimination, 12, v, 1) for v in more]
STEPS = 0, 4, 8, 12, 16, 24, 32
NEARLY = [(32, 32, 0, 0, 1), (64, 48, 0, 0, 1), (96, 48, 0, 0, 1), (64, 80, 0, 0, 1), (160, 80, 12, 0, 1)]
JOBS = {
    "short 1.60 3 98": (at(1.60, 0.0, 3.0, 98.5), [(288, 112, 12, 0, 1)]),
    "waves 1.60 0.714 133": (at(1.60, 0.0, 0.714, 133.0), WAVES(64, 48, *STEPS)),
    "waves 1.60 0.625 120": (at(1.60, 0.0, 0.625, 120.4), WAVES(64, 48, *STEPS)),
    "waves 1.60 0.556 98": (at(1.60, 0.0, 0.556, 98.5), WAVES(64, 48, *STEPS)),
    "waves 1.60 0.455 133": (at(1.60, 0.0, 0.455, 133.0), WAVES(160, 80, 0, 4, 8, 16, 24)),
    "waves 1.58 1.4 147": (at(1.58, 0.0, 1.4, 147.0), WAVES(64, 48, *STEPS)),
    "waves 1.58 0.714 162": (at(1.58, 0.0, 0.714, 162.5), WAVES(64, 48, *STEPS)),
    "waves 1.50 0.714 147": (at(1.50, 0.0, 0.714, 147.0), WAVES(64, 48, *STEPS)),
    "waves 1.34 0.714 198": (at(1.34, 0.0, 0.714, 198.5), WAVES(64, 48, *STEPS)),
    "waves 1.34 0.5 180": (at(1.34, 0.0, 0.5, 179.6), WAVES(160, 80, 0, 4, 8, 16, 24)),
    "waves 1.42 0.625 120": (at(1.42, 0.0, 0.625, 120.4), WAVES(64, 48, *STEPS)),
    "waves 1.58 0.455 147": (at(1.58, 0.0, 0.455, 147.0), WAVES(160, 80, 0, 4, 8, 16, 24)),
    "digits 1.34 1.1 198": (near(1.34, 1.1, 198.5), NEARLY),
    "digits 1.34 0.833 219": (near(1.34, 0.833, 219.4), NEARLY),
    "digits 1.34 1.2 219": (near(1.34, 1.2, 219.4), NEARLY),
    "digits 1.34 1.4 219": (at(1.34, 0.0, 1.4, 219.4), NEARLY),
    "digits 1.34 0.714 219": (at(1.34, 0.0, 0.714, 219.4), NEARLY),
    "digits 1.58 1.1 162": (near(1.58, 1.1, 162.5), NEARLY),
    "digits 1.58 0.833 162": (near(1.58, 0.833, 162.5), NEARLY),
    "digits 1.58 1.4 162": (at(1.58, 0.0, 1.4, 162.5), NEARLY),
    "digits 1.58 0.625 162": (at(1.58, 0.0, 0.625, 162.5), NEARLY),
    "largest 3 162 160": (at(1.33, 0.0, 3.0, 162.5), [(160, 80, 0, 0, 1)]),
    "largest 3 162 224": (at(1.33, 0.0, 3.0, 162.5), [(224, 112, 0, 0, 1)]),
    "largest 2.2 219 160": (at(1.33, 0.0, 2.2, 219.4), [(160, 80, 0, 0, 1)]),
    "largest 2.2 219 224": (at(1.33, 0.0, 2.2, 219.4), [(224, 112, 0, 0, 1)]),
}


def solve(program, p, way, work, threads=os.cpu_count(), words=None):
    n, k, ratio, x = p
    functions, elimination, more_kept, more, dense = way
    work.mkdir(parents=True, exist_ok=True)
    (work / "shape.txt").write_text(f"{ratio!r} 1.0\n")
    (work / "angles.txt").write_text("\n".join(repr(float(v)) for v in k2.ANGLES))
    w, gone = k1.waves(n, ratio, x), k1.lost(n, ratio, x)
    line = [program, repr(n), repr(k), work / "shape.txt", repr(x), work / "angles.txt", work / "out.txt", threads, more, repr((int(w * 1.1 * dense) + 0.5) / (w + more))]
    start = time.perf_counter()
    said = subprocess.run([str(v) for v in line + (words or ask(functions, elimination, 20 + 0.36 * gone + more_kept))], check=True, capture_output=True, text=True).stderr
    took = time.perf_counter() - start
    if words is None:
        assert int(re.search(r"of (\d+)", said)[1]) == functions and int(re.search(r"waves (\d+)", said)[1]) == w + more, said
    _, ext, sca, checks, m = hybrid.read(work / "out.txt")
    return ext[0], sca[0], [float(checks[c][0]) for c in CHECKS], m[0], took, int(re.search(r"short (\d+)", said)[1])


def one(program, name, out):
    p, ways = JOBS[name]
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    got = [solve(program, p, way, out / f"work{i}") for i, way in enumerate(ways)]
    w, gone = k1.waves(p[0], p[2], p[3]), k1.lost(p[0], p[2], p[3])
    long = p[3] * max(p[2] ** (2 / 3), p[2] ** (-1 / 3))
    text = [f"{name}: n {p[0]} k {p[1]} ratio {p[2]:.4f} x {p[3]:.2f}: {w} waves, {gone:.1f} lost, the longest radius {long:.0f}, times n {p[0] * long:.0f}"]
    text.append("   functions elimination kept waves | reciprocity  energy forward | against the last: ext and sca, any element, at | against the one before: any element | s, short")
    for i, way in enumerate(ways):
        e, s, (energy, odd, ahead), m, took, short = got[i]
        away = lambda q: (max(abs(e / q[0] - 1), abs(s / q[1] - 1)), np.abs(m - q[3]) / q[3][0])
        (cross, every), before = away(got[-1]), away(got[i - 1])[1].max() if i else 0.0
        where = k2.ANGLES[every.max(0).argmax()]
        text.append(f"   {way[0]:9} {way[1]:11} {way[2]:+4} {way[3]:+5} | {odd:11.1e} {energy:7.1e} {ahead:7.1e} | {cross:7.1e} {every.max():7.1e} {where:6g} | {before:7.1e} | {took:6.0f} {short}")
    print("\n".join(text), flush=True)
    file = re.sub(r"\W+", "-", name)
    (out / f"{file}.txt").write_text("\n".join(text) + "\n")
    np.savez_compressed(out / f"{file}.npz", ext=[q[0] for q in got], sca=[q[1] for q in got], matrix=[q[3] for q in got])


def largest(folder):
    for name in ("largest-3-162", "largest-2-2-219"):
        a, b = (np.load(next(Path(folder).glob(f"**/{name}-{d}.npz"))) for d in (160, 224))
        print(name, "160 against 224 digits: extinction, scattering, any element", *(f"{v:.1e}" for v in (abs(a["ext"][0] / b["ext"][0] - 1), abs(a["sca"][0] / b["sca"][0] - 1), (np.abs(a["matrix"][0] - b["matrix"][0]) / b["matrix"][0][0]).max())))


def shared(accepted, new, out):
    rule = [k1.SWITCH["pairs"], 0, k1.SWITCH["fours"], 0, k1.SWITCH["long"], 96.0]
    out, bad = Path(out), 0
    for i, (p, way) in enumerate([
        (near(1.52, 1.2, 89.2), (32, 32, 0, 0, 1)), (at(1.52, 0.003, 1.6, 80.7), (64, 32, 0, 0, 1)), (at(1.52, 0.003, 1.6, 80.7), (64, 48, 0, 0, 1)),
        (at(1.44, 0.001, 0.5, 80.7), (96, 48, 0, 0, 1)), (at(1.32, 0.0, 3.0, 66.1), (160, 80, 0, 0, 1)), (at(1.32, 0.0, 3.0, 44.3), (224, 112, 0, 0, 1)),
        (at(1.32, 0.0, 3.0, 44.3), (288, 112, 0, 0, 1)), (at(1.60, 0.0, 0.714, 80.7), None), (at(1.52, 0.018, 1.8, 73.0), None), (at(1.36, 0.08, 2.6, 66.1), None)]):
        words = rule if way is None else None
        way = way or (0, 0, 0, 0, 1)
        runs = {"new, 1 thread": (new, 1), "new, 4 threads": (new, 4)} | ({"accepted": (accepted, 1)} if way[0] != 288 else {})
        took, files = {}, {}
        for name, (program, threads) in runs.items():
            took[name] = solve(program, p, way, out / name, threads, words)[4]
            files[name] = (out / name / "out.txt").read_bytes()
        alike = len(set(files.values())) == 1
        bad += not alike
        print(p, "by the first table's rule" if words else way[:2], "THE SAME to the last byte" if alike else "DIFFERENT", {k: round(v, 1) for k, v in took.items()}, flush=True)
    sys.exit(bad)


if __name__ == "__main__":
    if sys.argv[1] == "names":
        print(json.dumps(list(JOBS)))
    else:
        dict(one=one, largest=largest, shared=shared)[sys.argv[1]](*sys.argv[2:])
