"""K1's discrete dipoles at x = 17 (tools/k1.py, dipoles), the same sum taken apart: every position of the axis is a run of its own, so
that many machines can share them. Particle, dipoles, positions, weights and gates are those of k1.py.

usage: dipoles.py same <adda> <out>                       a small particle in one run and in pieces: the two have to agree
       dipoles.py some <adda> <number> <of> <out>         the positions of one machine
       dipoles.py join <folder> <tmatrix> <out>           all positions together, judged as k1.py judges them
"""

import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import k1

PARTS, STEPS = 4, 16  # the cosine of the axis from 1 to 0 in four parts, 17 values in each; parts share their ends
FINE = 18, 12
LINE = "{}:\nmin={}\nmax={}\nJmin={}\nJmax={}\neps={}\nequiv={}\nperiodic={}\n"


def run(adda, work, p, fine, beta):
    """ADDA over all turns about the light, for one line of beta: (from, to, stages). Extinction, scattering, 4 pi S11."""
    work.mkdir(parents=True, exist_ok=True)
    lo, hi, stages = beta
    turns = (("alpha", 0, 360, 2, 6, 0, "true", "true"), ("beta", repr(float(lo)), repr(float(hi)), stages, stages, 0, "false", "false"), ("gamma", 0, 0, 1, 1, 0, "true", "true"))
    (work / "turns.dat").write_text("".join(LINE.format(*t) for t in turns))
    ask = [adda, "-shape", "ellipsoid", 1, p["ratio"], "-eq_rad", p["x"], "-m", p["n"], p["k"], "-dpl", fine, "-ntheta", 180, "-orient", "avg", "turns.dat", "-dir", "run"]
    with open(work / "print.txt", "w") as log:
        subprocess.run([str(a) for a in ask], cwd=work, check=True, stdout=log)
    cross = {a: float(b) for a, b in re.findall(r"(\w+)\s*=\s*(\S+)", (work / "run" / "CrossSec").read_text())}
    q = np.array([line.split() for line in (work / "run" / "mueller").read_text().splitlines()[1:]], float)
    assert np.allclose(q[:, 0], k1.DEGREES)
    return np.concatenate([[cross["Cext"], cross["Cext"] - cross["Cabs"]], 4 * np.pi * q[:, 1]])


def romberg(steps):
    """Weights of Romberg's rule on steps + 1 even points of a stretch of length one."""
    stages = int(np.log2(steps))
    rows = []
    for j in range(stages + 1):
        w, jump = np.zeros(steps + 1), steps >> j
        w[::jump] = jump / steps
        w[[0, -1]] /= 2
        rows.append(w)
    for k in range(1, stages + 1):
        rows = [(4**k * b - a) / (4**k - 1) for a, b in zip(rows, rows[1:])]
    return rows[0]


def same(adda, out):
    p, w = dict(n=1.33, k=0.01, ratio=3.0, x=3.0), romberg(STEPS)
    adda, out = Path(adda).resolve(), Path(out)
    lo, hi = np.degrees(np.arccos([0.75, 0.5]))
    whole = run(adda, out / "whole", p, 12, (lo, hi, 4))
    at = np.degrees(np.arccos(np.linspace(0.75, 0.5, STEPS + 1)))
    with ThreadPoolExecutor(4) as pool:
        got = np.array(list(pool.map(lambda i: run(adda, out / f"one{i}", p, 12, (at[i], at[i], 1)), range(STEPS + 1))))
    odd = np.abs(w @ got / whole - 1).max()
    print(f"one run against {STEPS + 1} pieces, extinction, scattering and S11 at every degree: {odd:.1e}")
    assert odd < 1e-7


def some(adda, number, of, out):
    adda, out = Path(adda).resolve(), Path(out)
    out.mkdir(parents=True, exist_ok=True)
    jobs = [(fine, i) for fine in FINE for i in range(PARTS * STEPS + 1)][int(number) :: int(of)]
    cos = np.linspace(1, 0, PARTS * STEPS + 1)

    def one(job):
        fine, i = job
        beta = float(np.degrees(np.arccos(cos[i])))
        np.save(out / f"at{fine}-{i}.npy", run(adda, out / f"work{fine}-{i}", k1.OUTSIDE, fine, (beta, beta, 1)))
        print("done", fine, i, flush=True)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, jobs))


def join(folder, program, out):
    """The sums of the four parts are laid where k1.py looks for what ADDA wrote, and k1.py, as it was frozen, does the rest."""
    out, w = Path(out).resolve(), romberg(STEPS)
    held = {f.stem: f for f in Path(folder).glob("**/at*.npy")}
    for fine in FINE:
        q = np.array([np.load(held[f"at{fine}-{i}"]) for i in range(PARTS * STEPS + 1)])  # a position that is missing stops this
        for s in range(PARTS):
            ext, sca, *light = w @ q[s * STEPS : (s + 1) * STEPS + 1]
            to = out / "ready" / f"dipoles{fine}-{s}"
            to.mkdir(parents=True, exist_ok=True)
            (to / "CrossSec").write_text(f"Cext\t= {float(ext)!r}\nCabs\t= {float(ext - sca)!r}\n")
            (to / "mueller").write_text("theta s11\n" + "".join(f"{a!r} {float(v / (4 * np.pi))!r}\n" for a, v in zip(k1.DEGREES.tolist(), light)))
    hand = out / "ready" / "adda"
    hand.write_text(f"#!/bin/sh\nmkdir -p run && cp '{out}/ready/'$(basename \"$PWD\")/* run/\n")
    hand.chmod(0o755)
    subprocess.run([sys.executable, Path(k1.__file__).resolve(), "dipoles", program, hand, out / "judged"], check=True)


if __name__ == "__main__":
    dict(same=same, some=some, join=join)[sys.argv[1]](*sys.argv[2:])
