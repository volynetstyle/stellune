"""Why do AERONET's two scans of one hour disagree near the Sun? Point by point, training sites only. A diagnosis: it decides nothing.

usage: plane.py one <aeronet folder> <spheroids.npz> <out folder> <site>

For each day and band: ln(computed / measured) at every point of the almucantar and of the principal plane, one description for both,
and what the difference may depend on. The plane is given the depth of its own time.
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
    table = truth.Spheroids(path)
    row = truth.measure(row, table)
    site, date = day["site"], day["time"].date()
    suns = [s for s in aeronet.depths(aeronet.fetch(folder, f"{date}-sun", "print_web_data_v3", site, date, date, AOD20=1, AVG=10)) if all(np.isfinite(s[1].get(f"AOD_{b}nm", np.nan)) for b in (440, 675))]
    out = []
    for band, al, pl in zip(aeronet.BANDS, day["almucantar"], day["plane"]):
        if pl is None:
            continue
        ext, sca, p = truth.particles(row, table, 1000 * pl["um"])
        greek = transfer.moments(p, spheroids.ANGLES, skylight.MOMENTS)
        own = min(suns, key=lambda s: abs(s[0] - pl["time"]))
        said = dict(site=site, time=str(day["time"]), band=band, minutes=(pl["time"] - al["time"]).total_seconds() / 60, sza=[al["sza"], pl["sza"]], depth=[day["sun"][1][f"AOD_{band}nm"], own[1][f"AOD_{band}nm"]], sun_minutes=abs((own[0] - pl["time"]).total_seconds()) / 60, exponent=float(day["sun"][1].get("440-870_Angstrom_Exponent", np.nan)), spheres=row["Sphericity_Factor(%)"])
        for name, scan, sun in (("almucantar", al, day["sun"]), ("plane", pl, own)):
            seen = nature.points(scan) if name == "almucantar" else nature.plane(scan)
            g = nature.surroundings(day | {"sun": sun}, band, scan, row)
            sky = g["sun"] * skylight.sky(g["air"], g["gas"], g["depth"], sca / ext, greek, g["ground"], scan["sza"], seen[0], seen[1])
            # below the Sun the sign is minus; the almucantar's two sides were put together, their unevenness is kept
            sign = np.where((name == "plane") & (seen[0] * np.where(seen[1] == 180, -1, 1) > scan["sza"]), -1, 1)
            said[name] = dict(angle=(sign * seen[2]).round(3).tolist(), error=np.log(sky / seen[3]).round(4).tolist(), light=np.log(seen[3]).round(4).tolist(), uneven=seen[4].round(4).tolist())
        out.append(said)
    return out


if __name__ == "__main__":
    folder, path, to, site = sys.argv[2:6]
    days, _ = aeronet.days(folder, site)
    rows = truth.rows(folder, site)
    with ProcessPoolExecutor(int(os.environ.get("CORES", os.cpu_count()))) as pool:
        got = [q for part in pool.map(one, [(folder, path, d, rows[d["time"]]) for d in days if d["time"] in rows]) for q in part]
    Path(to).mkdir(exist_ok=True)
    (Path(to) / f"{site}.json").write_text(json.dumps(got))
    print(site, len(days), "days,", len(got), "pairs of scans")
