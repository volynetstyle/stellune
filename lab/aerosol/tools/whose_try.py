"""Does the criterion (whose.py) say what it should when the answer is known? Tried before anything of the real answer is computed.

usage: whose_try.py <folder of ceiling.py's files> <folder of plane.py's files> <aeronet folder> <table.npz> <file for the days' distances>

Real are the days, the cells, the planes that amendment 5 leaves out, the distances of a day's optics from AERONET's (ln of the ratio of
the phase functions, by ring), and the scatter: what the full description misses the measured sky by, less the median of its cell. So
nothing is left of what the real sky says. Made up is the place of the sky: 0 is AERONET's optics, 1 the table's, 2 the doubled one.
"""

import contextlib
import io
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import aeronet
import anomaly
import nature
import spheroids
import truth
import whose


def distances(job):
    """Of a site: {time|band: [T, doubled, spheres][ring]}, ln of P11 over AERONET's, the mean over the angles of a ring."""
    folder, path, site, times = job
    table, rows = truth.Spheroids(path), truth.rows(folder, site)
    g, out = spheroids.ANGLES, {}
    for t, row in rows.items():
        if str(t) in times and "own" in row:
            row = truth.measure(row, table)
            for band in aeronet.BANDS:
                o = whose.optics(row, table, band)
                out[f"{t}|{band}"] = [[float(np.log(o[w][1][0] / o["A"][1][0])[(g >= lo) & (g < hi)].mean()) for lo, hi in nature.RINGS] for w in whose.FOUR[1:]]
    return site, out


def scatter(ceiling, plane, off):
    """The days as whose.py has them, with the error of the full description less the median of its cell."""
    late = {}
    for f in Path(plane).rglob("*.json"):  # the plane with the depth of its own time, as in cells.py
        for x in json.loads(f.read_text()):
            g, e = np.abs(x["plane"]["angle"]), np.array(x["plane"]["error"])
            for r, (lo, hi) in enumerate(nature.RINGS):
                if ((g >= lo) & (g < hi)).any():
                    late[x["site"], x["time"], x["band"], r] = float(e[(g >= lo) & (g < hi)].mean())
    out, cells = [], {}
    for f in Path(ceiling).rglob("*.json"):
        for q in json.loads(f.read_text()):
            if q["scan"] == "plane":
                if (q["site"], q["time"], q["band"], q["ring"]) not in late:
                    continue
                q["e"] = late[q["site"], q["time"], q["band"], q["ring"]]
            out.append(q)
            if q["thick"] >= 0.2 and q["seen"] and (q["scan"] == "almucantar" or abs(off.get((q["site"], q["time"], q["band"]), np.nan)) <= anomaly.CUT):
                cells.setdefault((q["scan"], aeronet.AIR[q["site"]], q["band"], q["ring"]), []).append(q["e"])
    for q in out:
        q["n"] = q["e"] - np.median(cells.get((q["scan"], aeronet.AIR[q["site"]], q["band"], q["ring"]), [q["e"]]))
    return out


def sky(days, far, off, place, near=1.0, noise=1.0, of_spheres=False):
    """The criterion on a sky at this place; near shrinks the table's distance from AERONET's, noise stretches the scatter."""
    got = []
    for q in days:
        t, two, balls = (v[q["ring"]] for v in far[q["site"]][f"{q['time']}|{q['band']}"])
        real = balls if of_spheres else place * near * t
        e = {w: noise * q["n"] + v - real for w, v in (("A", 0.0), ("T", near * t), ("doubled", near * two), ("spheres", balls))}
        got.append({k: q[k] for k in ("site", "time", "band", "scan", "ring", "seen", "thick")} | dict(e=e, u=dict(A=q["u"], T=q["u"])))
    with contextlib.redirect_stdout(io.StringIO()):
        return whose.judge(got, off)


CASES = (
    ("the table's", "THE TABLE", dict(place=1.0)),
    ("AERONET's", "AERONET", dict(place=0.0)),
    ("halfway between them", "NOT TELL", dict(place=0.5)),
    ("beyond the table, at the doubled one", "THE TABLE", dict(place=2.0)),
    ("the table's, half as far from AERONET's", "THE TABLE", dict(place=1.0, near=0.5)),
    ("AERONET's, half as far from the table's", "AERONET", dict(place=0.0, near=0.5)),
    ("the table's, but the two are alike to 1/50", "BLIND to doubled", dict(place=1.0, near=0.02)),
    ("AERONET's, but the two are alike to 1/50", "BLIND to doubled", dict(place=0.0, near=0.02)),
    ("the table's, under 30 times the scatter", "BLIND to doubled", dict(place=1.0, noise=30.0)),
    ("AERONET's, under 30 times the scatter", "BLIND to doubled", dict(place=0.0, noise=30.0)),
    ("that of spheres", "BLIND to", dict(place=0.0, of_spheres=True)),
)

if __name__ == "__main__":
    ceiling, plane, folder, path, kept = sys.argv[1:6]
    off = {s["key"]: anomaly.off(s) for s in anomaly.scans(plane, folder)}
    days = scatter(ceiling, plane, off)
    if not Path(kept).exists():
        jobs = [(folder, path, s, {q["time"] for q in days if q["site"] == s}) for s in aeronet.AIR]
        with ProcessPoolExecutor(int(os.environ.get("CORES", 4))) as pool:
            Path(kept).write_text(json.dumps(dict(pool.map(distances, jobs))))
    far = json.loads(Path(kept).read_text())
    days = [q for q in days if f"{q['time']}|{q['band']}" in far[q["site"]]]
    size = np.array([far[q["site"]][f"{q['time']}|{q['band']}"][0][q["ring"]] for q in days])
    print(len({(q["site"], q["time"]) for q in days}), "days; scatter of a day, median of its size:", f"{100 * np.median(np.abs([q['n'] for q in days])):.1f} %;", "distance of the table from AERONET's, root mean square:", f"{100 * np.sqrt(np.mean(size**2)):.1f} %")
    print(f"{'the sky is':46}{'S of A, T, doubled, spheres, %':>34}{'D of T, %':>26}{'D of doubled, %':>26}{'D of spheres, %':>26}   as it should   the answer")
    jobs = [(days, far, off, c) for c in CASES]
    good = True
    for (name, want, case), (s, d, said) in zip(CASES, (sky(days, far, off, **c[2]) for c in CASES)):
        good &= want in said
        inside = lambda w: f"{100 * (s[w] - s['A']):+.2f} ({100 * d[w][0]:+.2f} {100 * d[w][1]:+.2f})"
        print(f"{name:46}" + "  ".join(f"{100 * s[w]:.2f}" for w in whose.FOUR).rjust(34) + "".join(inside(w).rjust(26) for w in whose.FOUR[1:]) + f"   {'yes' if want in said else 'NO':12}   {said}")
    # the mirror: with the scatter's sign turned, a sky of AERONET's is a sky of the table's seen from the other side
    a, b = sky(days, far, off, 1.0), sky(days, far, off, 0.0, noise=-1.0)
    gap = max(abs(a[0]["T"] - b[0]["A"]), abs(a[0]["A"] - b[0]["T"]), *np.abs(a[1]["T"] + b[1]["T"][::-1]))
    good &= gap < 1e-12
    print(f"mirror: S and the interval of D change sides to {gap:.0e}")
    print("ALL AS THEY SHOULD BE" if good else "NOT AS IT SHOULD BE")
