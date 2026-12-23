"""7.1, the ceiling: the full description of AERONET against the measured almucantar and principal plane, on training sites.

usage: ceiling.py one <aeronet folder> <spheroids.npz or -> <out folder> <site>
       ceiling.py all <out folder>
"""

import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
import nature
import skylight
import spheroids
import transfer
import truth


def one(job):
    folder, path, day, row = job
    table = truth.Spheroids(path) if path != "-" else truth.no_spheroids
    if path != "-":
        row = truth.measure(row, table)
    out = []
    for band, scan, plane in zip(aeronet.BANDS, day["almucantar"], day["plane"]):
        given = nature.surroundings(day, band, scan, row)
        ext, sca, p = truth.particles(row, table, 1000 * scan["um"], share=None if path != "-" else 1.0)
        greek = transfer.moments(p, spheroids.ANGLES, skylight.MOMENTS)
        for what, s in (("almucantar", scan), ("plane", plane)):
            if s is None:
                continue
            seen = nature.points(s) if what == "almucantar" else nature.plane(s)
            if seen.shape[1] < 5:
                continue
            for ring, q in enumerate(nature.errors(given, sca / ext, greek, seen, s["sza"])):
                if q:
                    out.append(dict(site=day["site"], time=str(day["time"]), band=band, scan=what, ring=ring, e=q[0], u=q[1], seen=q[2], thick=given["depth"] * given["mass"], spheres=row["Sphericity_Factor(%)"]))
    return out


if __name__ == "__main__":
    if sys.argv[1] == "one":
        folder, path, to, site = sys.argv[2:6]
        days, _ = aeronet.days(folder, site)
        rows = truth.rows(folder, site)
        jobs = [(folder, path, d, rows[d["time"]]) for d in days if d["time"] in rows and (path != "-" or rows[d["time"]]["Sphericity_Factor(%)"] >= 98)]
        with ProcessPoolExecutor(int(os.environ.get("CORES", os.cpu_count()))) as pool:
            got = [q for part in pool.map(one, jobs) for q in part]
        Path(to).mkdir(exist_ok=True)
        (Path(to) / f"{site}.json").write_text(json.dumps(got))
        print(site, len(jobs), "days")
        files = [Path(to) / f"{site}.json"]
    else:
        files = sorted(Path(sys.argv[2]).rglob("*.json"))
    got = [q for f in files for q in json.loads(f.read_text())]
    print(f"{'':30}" + "".join(f"{a:g}-{b:g}".rjust(22) for a, b in ((r[0], min(r[1], 180)) for r in nature.RINGS)))
    for scan in ("almucantar", "plane"):
        for air in aeronet.TRAINING:
            for band in aeronet.BANDS:
                line = ""
                for ring in range(len(nature.RINGS)):
                    c = [q for q in got if (q["scan"], aeronet.AIR.get(q["site"]), q["band"], q["ring"]) == (scan, air, band, ring) and q["thick"] >= 0.2 and q["seen"]]
                    v = nature.verdict([q["e"] for q in c], [q["u"] for q in c], [q["site"] for q in c])
                    line += (f"{100 * v['median']:+.1f} ({100 * v['low']:+.1f} {100 * v['high']:+.1f}) {v['verdict'][:4]}" if v["days"] else "-").rjust(22)
                if line.strip(" -"):
                    print(f"{scan:11}{air:8}{band:5}{'':6}{line}")
