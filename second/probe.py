"""K2, before the second table: what the particles that are known to be wrong lack. Digits in the elimination, digits kept of the integrals,
digits in the functions, waves or points? Each particle is solved in several ways on one machine, and every way is held against the best one.
It decides nothing; every particle here has been seen before.

usage: probe.py <solver> <number> <out>      number: which particle of LIST
       probe.py count
"""

import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path("lab/aerosol").resolve()), str(Path("lab/aerosol/tools").resolve())]
import hybrid
import k1
import k2
from hybrid import CHECKS

sizes = [float(v) for v in k2.steps(0.1 * np.arange(54, 70))]
size = lambda v: min(sizes, key=lambda s: abs(s - v))
shape = lambda v: float(min(hybrid.SHAPES[:, 0], key=lambda s: abs(s - v)))
at = lambda n, k, ratio, x: (n, k, shape(ratio), size(x))

LOW, MID, HIGH, MOST, SHORT, LARGE = "low", "mid", "high", "most", "short", "large"
LIST = [
    # 24 to 45 lost: 64 digits in the functions, 32 in the elimination
    (at(1.60, 0.0, 1.6, 89.2), LOW), (at(1.60, 0.08, 1.6, 89.2), LOW), (at(1.52, 0.003, 1.6, 80.7), LOW), (at(1.60, 0.0, 0.625, 120.4), LOW),
    (at(1.60, 0.0, 1.4, 133.0), LOW), (at(1.60, 0.0, 0.714, 133.0), LOW), (at(1.40, 0.008, 1.4, 133.0), LOW), (at(1.60, 0.0, 0.714, 108.9), LOW),
    (at(1.52, 0.003, 0.714, 120.4), LOW), (at(1.52, 0.003, 1.4, 98.5), LOW),
    # 45 to 64
    (at(1.60, 0.0, 0.556, 98.5), MID), (at(1.60, 0.0, 0.625, 133.0), MID),
    # 64 to 96
    (at(1.60, 0.0, 0.5, 120.4), HIGH), (at(1.60, 0.0, 0.5, 133.0), HIGH), (at(1.52, 0.018, 1.8, 133.0), HIGH), (at(1.60, 0.0, 1.8, 133.0), HIGH), (at(1.60, 0.0, 2.0, 120.4), HIGH),
    # from 96 on
    (at(1.60, 0.0, 2.0, 133.0), MOST),
    # one of the five whose control lacked digits at 224
    (at(1.60, 0.0, 3.0, 98.5), SHORT),
    # larger than anything solved so far, at an index that no table has: how long, and with what digits
    ((1.33, 0.0, shape(3.0), 133.0), LARGE), ((1.33, 0.0, shape(0.333), 133.0), LARGE), ((1.33, 0.0, shape(3.0), 147.0), LARGE), ((1.33, 0.0, shape(2.2), 180.0), LARGE),
]
# (functions, elimination, digits kept beyond the rule, waves beyond the rule, points over the rule's); the last one is the measure
WAYS = {
    LOW: [(32, 32, 0, 0, 1), (64, 32, 0, 0, 1), (64, 32, 12, 0, 1), (64, 32, 24, 0, 1), (64, 48, 0, 0, 1), (64, 48, 12, 0, 1), (64, 80, 12, 0, 1), (96, 48, 12, 0, 1), (64, 48, 12, 4, 1), (160, 80, 12, 0, 1)],
    MID: [(64, 48, 0, 0, 1), (64, 48, 12, 0, 1), (64, 80, 0, 0, 1), (64, 80, 12, 0, 1), (96, 80, 12, 0, 1), (64, 48, 0, 4, 1), (160, 80, 12, 4, 1), (160, 80, 12, 0, 1.5), (160, 80, 12, 0, 1)],
    HIGH: [(96, 48, 0, 0, 1), (96, 48, 12, 0, 1), (96, 80, 0, 0, 1), (96, 80, 12, 0, 1), (96, 48, 0, 4, 1), (160, 80, 12, 4, 1), (160, 80, 12, 0, 1.5), (160, 80, 12, 0, 1)],
    MOST: [(160, 80, 0, 0, 1), (160, 80, 12, 0, 1), (160, 80, 0, 4, 1), (224, 112, 12, 4, 1), (224, 112, 12, 0, 1)],
    SHORT: [(160, 80, 0, 0, 1), (224, 112, 12, 0, 1), (288, 112, 12, 0, 1)],
    LARGE: [(160, 80, 0, 0, 1), (160, 80, 12, 0, 1), (224, 112, 0, 0, 1), (224, 112, 12, 0, 1)],
}
NEVER = 1e9


def ask(functions, elimination, kept):
    """The solver's words from the tenth on."""
    level = [32, 64, 96, 160, 224, 288].index(functions)
    up = lambda i: 0 if level >= i else NEVER
    return [up(1), 0, up(2), kept, 0 if elimination >= 48 else NEVER, up(3), 0 if elimination >= 80 else NEVER, 28 if functions >= 224 else 12, up(4), up(5)]


def solve(program, p, way, work, angles=k2.ANGLES):
    n, k, ratio, x = p
    functions, elimination, more_kept, more, dense = way
    work.mkdir(parents=True, exist_ok=True)
    (work / "shape.txt").write_text(f"{ratio!r} 1.0\n")
    (work / "angles.txt").write_text("\n".join(repr(float(v)) for v in angles))
    w, gone = k1.waves(n, ratio, x), k1.lost(n, ratio, x)
    density = (int(w * 1.1 * dense) + 0.5) / (w + more)
    line = [program, repr(n), repr(k), work / "shape.txt", repr(x), work / "angles.txt", work / "out.txt", 1, more, repr(density)]
    line += ask(functions, elimination, 20 + 0.36 * gone + more_kept)
    start = time.perf_counter()
    said = subprocess.run([str(v) for v in line], check=True, capture_output=True, text=True).stderr
    took = time.perf_counter() - start
    assert int(re.search(r"of (\d+)", said)[1]) == functions and int(re.search(r"waves (\d+)", said)[1]) == w + more, said
    _, ext, sca, checks, m = hybrid.read(work / "out.txt")
    return ext[0], sca[0], [float(checks[c][0]) for c in CHECKS], m[0], took, int(re.search(r"short (\d+)", said)[1])


def main(program, number, out):
    p, kind = LIST[int(number)]
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    ways = WAYS[kind]
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        got = list(pool.map(lambda i: solve(program, p, ways[i], out / f"work{i}"), sorted(range(len(ways)), key=lambda i: -ways[i][0] - ways[i][1])))
    order = sorted(range(len(ways)), key=lambda i: -ways[i][0] - ways[i][1])
    got = dict(zip(order, got))
    best = got[len(ways) - 1]
    w, gone = k1.waves(p[0], p[2], p[3]), k1.lost(p[0], p[2], p[3])
    text = [f"n {p[0]} k {p[1]} ratio {p[2]:.4f} x {p[3]:.2f}: {w} waves, {gone:.1f} lost, the rule keeps {20 + 0.36 * gone:.1f}"]
    text.append("   functions elimination kept waves points | reciprocity  energy forward | against the best: ext and sca, any element | s, short")
    for i, way in enumerate(ways):
        e, s, (energy, odd, ahead), m, took, short = got[i]
        off = max(abs(e / best[0] - 1), abs(s / best[1] - 1)), (np.abs(m - best[3]) / best[3][0]).max()
        text.append(f"   {way[0]:9} {way[1]:11} {way[2]:+4} {way[3]:+5} {way[4]:6} | {odd:11.1e} {energy:7.1e} {ahead:7.1e} | {off[0]:7.1e} {off[1]:7.1e} | {took:6.0f} {short}")
    print("\n".join(text), flush=True)
    (out / f"probe{number}.txt").write_text("\n".join(text) + "\n")


if __name__ == "__main__":
    if sys.argv[1] == "count":
        print(json.dumps(list(range(len(LIST)))))
    else:
        main(*sys.argv[1:])
