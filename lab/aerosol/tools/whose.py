"""Whose optics? The independent criterion, CRITERION.md, approved before anything of it was computed. Training sites only.

usage: whose.py one <aeronet folder> <table.npz> <out folder> <site>     four skies against both scans of every day
       whose.py verdict <folder of all outs> <aeronet folder>

Sizes, index and share of spheres are AERONET's, and so are depth, gases and ground. Four optics are made of them:
  A        the phase functions and albedos that AERONET publishes
  T        those of the table
  doubled  T with its distance from A doubled: ln P11 = 2 ln T - ln A, and the albedo likewise
  spheres  spheres in the place of all spheroids
"""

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
import skylight
import spheroids
import transfer
import truth

FOUR = "A", "T", "doubled", "spheres"
DRAWS, FEWEST = 4000, 30


def optics(row, table, nm):
    """{description: (albedo, P11 P12 P33 P34)} of a row that truth.measure has been given."""
    bare = {k: v for k, v in row.items() if k not in ("own", "table")}
    ext, sca, t = truth.particles(bare, table, nm)
    whole, part, a = truth.particles(row, table, nm)
    ball, round_, s = truth.particles(bare, table, nm, share=1.0)
    mu = np.cos(np.radians(spheroids.ANGLES))
    far = t * t[0] / a[0]
    far /= np.trapezoid(far[0], mu) / np.trapezoid(t[0], mu)
    return {"A": (part / whole, a), "T": (sca / ext, t), "doubled": (np.clip(2 * sca / ext - part / whole, 0, 1), far), "spheres": (round_ / ball, s)}


def one(job):
    folder, path, day, row = job
    table = truth.Spheroids(path)
    row = truth.measure(row, table)
    site, date = day["site"], day["time"].date()
    suns = [s for s in aeronet.depths(aeronet.fetch(folder, f"{date}-sun", "print_web_data_v3", site, date, date, AOD20=1, AVG=10)) if all(np.isfinite(s[1].get(f"AOD_{b}nm", np.nan)) for b in aeronet.BANDS)]
    errors, scans = [], []
    for band, al, pl in zip(aeronet.BANDS, day["almucantar"], day["plane"]):
        said = dict(site=site, time=str(day["time"]), band=band)
        both = {}
        for name, scan in (("almucantar", al), ("plane", pl)):
            if scan is None:
                continue
            sun = day["sun"] if name == "almucantar" else min(suns, key=lambda s: abs(s[0] - pl["time"]))  # the plane has the depth of its own time
            seen = nature.points(scan) if name == "almucantar" else nature.plane(scan)
            given = nature.surroundings(day | {"sun": sun}, band, scan, row)
            sign = np.where((name == "plane") & (seen[0] * np.where(seen[1] == 180, -1, 1) > scan["sza"]), -1, 1)
            both[name] = dict(angle=(sign * seen[2]).round(3).tolist(), light=np.log(seen[3]).round(4).tolist()), scan["sza"], sun[1][f"AOD_{band}nm"]
            if seen.shape[1] < 5:
                continue
            found = {}
            for what, (albedo, p) in optics(row, table, 1000 * scan["um"]).items():
                greek = transfer.moments(p, spheroids.ANGLES, skylight.MOMENTS)
                if what in ("A", "T"):
                    found[what] = nature.errors(given, albedo, greek, seen, scan["sza"])
                else:
                    e = np.log(given["sun"] * skylight.sky(given["air"], given["gas"], given["depth"], albedo, greek, given["ground"], scan["sza"], seen[0], seen[1]) / seen[3])
                    rings = [(seen[2] >= lo) & (seen[2] < hi) for lo, hi in nature.RINGS]
                    found[what] = [(e[m].mean(),) if m.any() else None for m in rings]
            for ring in range(len(nature.RINGS)):
                if found["A"][ring]:
                    q = {w: v[ring] for w, v in found.items()}
                    errors.append(said | dict(scan=name, ring=ring, e={w: float(v[0]) for w, v in q.items()}, u={w: float(q[w][1]) for w in ("A", "T")}, seen=bool(q["A"][2] and q["T"][2]), thick=float(given["depth"] * given["mass"])))
        if len(both) == 2:  # as tools/plane.py writes them, for the rule of amendment 5
            a, p = both["almucantar"], both["plane"]
            scans.append(said | dict(almucantar=a[0], plane=p[0], sza=[a[1], p[1]], depth=[a[2], p[2]]))
    return errors, scans


def medians(e, counts):
    """Of the values e with these multiplicities [draw, value]."""
    order = np.argsort(e)
    c = np.cumsum(counts[:, order], 1)
    n = c[:, -1:]
    at = lambda k: e[order][(c > k).argmax(1)]
    return (at((n - 1) // 2) + at(n // 2)) / 2


def word(d):
    """The answer, from the 5th and the 95th percentile of D for T and for the two controls. Corrected: a sky that is told from A on T's side
    does not ask the doubled one, for it may then stand as far off as A, on the other side."""
    table = d["T"][1] < 0
    blind = [w for w in ("doubled", "spheres") if not d[w][0] > 0 and not (w == "doubled" and table)]
    if blind:
        return f"BLIND to {' and '.join(blind)}; it decides nothing, the question goes back to the user"
    return "the sky sides with THE TABLE" if table else "the sky sides with AERONET" if d["T"][0] > 0 else "the sky does NOT TELL THEM APART, so the table is taken"


def verdict(folder, aero):
    folder = Path(folder)
    got = [q for f in sorted(folder.glob("**/errors/*.json")) for q in json.loads(f.read_text())]
    off = {}
    for d in sorted({f.parent for f in folder.glob("**/scans/*.json")}):
        off |= {s["key"]: anomaly.off(s) for s in anomaly.scans(d, aero)}
    assert {q["site"] for q in got} == set(aeronet.AIR), "not all stations are there"
    return judge(got, off)


def judge(got, off):
    """Prints everything; returns S of the four, their intervals of D and the answer."""
    days = sorted({(q["site"], q["time"]) for q in got})
    number = {d: i for i, d in enumerate(days)}
    good = [q for q in got if q["thick"] >= 0.2 and q["seen"] and (q["scan"] == "almucantar" or abs(off.get((q["site"], q["time"], q["band"]), np.nan)) <= anomaly.CUT)]
    print(len(days), "days;", len(got), "of day, scan, band and ring,", len(good), "of them count;", sum(not abs(v) <= anomaly.CUT for v in off.values()), "of", len(off), "planes are left out by amendment 5")

    rng = np.random.default_rng(20261224)
    counts = np.zeros((DRAWS, len(days)), int)
    for site in aeronet.AIR:
        own = np.array([i for d, i in number.items() if d[0] == site])
        for row, taken in zip(counts, rng.integers(0, own.size, (DRAWS, own.size))):
            row[own] += np.bincount(taken, minlength=own.size)

    cells = {}
    for q in good:
        cells.setdefault((q["scan"], aeronet.AIR[q["site"]], q["band"], q["ring"]), []).append(q)
    use = [c for c in cells if len(cells[c]) >= FEWEST]
    at = {c: np.array([number[q["site"], q["time"]] for q in cells[c]]) for c in use}
    once = np.ones((1, len(days)), int)
    of = lambda what, n: np.stack([medians(np.array([q["e"][what] for q in cells[c]]), n[:, at[c]]) for c in use], -1)  # [draw, cell]
    plain, drawn = {w: of(w, once)[0] for w in FOUR}, {w: of(w, counts) for w in FOUR}
    size = lambda m: np.sqrt((m**2).mean(-1))

    for what in ("A", "T"):
        print(f"\n{what}: the ceiling again, median, 90 % interval, verdict of 7.3" + "".join(f"{lo:g}-{min(hi, 180):g}".rjust(24) for lo, hi in nature.RINGS))
        words = []
        for scan in ("almucantar", "plane"):
            for air in aeronet.TRAINING:
                for band in aeronet.BANDS:
                    line = ""
                    for ring in range(len(nature.RINGS)):
                        c = cells.get((scan, air, band, ring), [])
                        v = nature.verdict([q["e"][what] for q in c], [q["u"][what] for q in c], [q["site"] for q in c])
                        words.append(v["verdict"])
                        line += (f"{100 * v['median']:+.1f} ({100 * v['low']:+.1f} {100 * v['high']:+.1f}) {v['verdict'][:4]}" if v["days"] else "-").rjust(24)
                    print(f"  {scan:11}{air:8}{band:5}{line}")
        for i, scan in enumerate(("almucantar", "plane")):
            print(f"  {scan}:", {w: words[60 * i : 60 * i + 60].count(w) for w in ("PASS", "FAIL", "UNDECIDED", "INCONCLUSIVE")})

    print(f"\n{len(use)} cells of {FEWEST} days and more. Root mean square of their medians, %; D against A with its 90 % interval")
    result = {}
    for what in FOUR:
        d = size(drawn[what]) - size(drawn["A"])
        result[what] = np.percentile(d, [5, 95])
        print(f"  {what:8} S {100 * size(plain[what]):.2f}" + ("" if what == "A" else f"   D {100 * (size(plain[what]) - size(plain['A'])):+.2f} ({100 * result[what][0]:+.2f} {100 * result[what][1]:+.2f})"))
    print("  parts, deciding nothing (S of A, T, doubled, spheres):")
    for name, k in (("almucantar", lambda c: c[0] == "almucantar"), ("plane", lambda c: c[0] == "plane"), ("440 nm", lambda c: c[2] == 440), ("675 nm", lambda c: c[2] == 675), *((air, lambda c, air=air: c[1] == air) for air in aeronet.TRAINING), *((f"{lo:g} to {min(hi, 180):g} degrees", lambda c, r=r: c[3] == r) for r, (lo, hi) in enumerate(nature.RINGS))):
        m = np.array([k(c) for c in use])
        if m.any():
            print(f"    {name:18}{m.sum():4} cells  " + "  ".join(f"{100 * size(plain[w][m]):5.2f}" for w in FOUR))
    print("\nCRITERION:", word(result))
    if result["T"][1] < 0 and not result["doubled"][0] > 0:
        print("  (the text before the correction would have said BLIND to doubled)")
    return {w: size(plain[w]) for w in FOUR}, result, word(result)


if __name__ == "__main__":
    if sys.argv[1] == "verdict":
        verdict(*sys.argv[2:])
    else:
        folder, path, to, site = sys.argv[2:6]
        days, _ = aeronet.days(folder, site)
        rows = truth.rows(folder, site)
        with ProcessPoolExecutor(int(os.environ.get("CORES", os.cpu_count()))) as pool:
            got = list(pool.map(one, [(folder, path, d, rows[d["time"]]) for d in days if d["time"] in rows]))
        for i, name in enumerate(("errors", "scans")):
            (Path(to) / name).mkdir(parents=True, exist_ok=True)
            (Path(to) / name / f"{site}.json").write_text(json.dumps([q for g in got for q in g[i]]))
        print(site, len(got), "days")
