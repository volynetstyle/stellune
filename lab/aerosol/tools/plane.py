"""Why do AERONET's two scans of one hour disagree near the Sun? Point by point, training sites only. A diagnosis: it decides nothing.

usage: plane.py one <aeronet folder> <spheroids.npz> <out folder> <site>
       plane.py later <the same>       the last almucantar of the same days instead of the first, if the Sun is going down
       plane.py all <out folder>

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
from scipy.stats import spearmanr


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


NEAR = np.array([3.5, 4, 5, 6])  # both sides of the Sun are measured there
FAR = np.array([8, 10, 12, 14, 16, 20, 25, 30, 40, 60, 80, 100, 120])


def pair(q):
    """The plane less the almucantar at NEAR below, NEAR above and FAR; and how steeply the light falls there, 1/degree."""
    a, p = q["almucantar"], q["plane"]
    g, e, l = (np.array(a[k]) for k in ("angle", "error", "light"))
    g, i = np.unique(g, return_index=True)
    e, l = e[i], l[i]
    x, d = np.array(p["angle"]), np.array(p["error"])
    want = np.r_[-NEAR, NEAR, FAR]
    if g.size < 6 or g[0] > 3.6:
        return None
    at = np.abs(want)
    out = np.array([np.mean(d[np.abs(x - w) < 0.01]) if (np.abs(x - w) < 0.01).any() else np.nan for w in want]) - np.interp(at, g, e, right=np.nan)
    lg = np.log(g)
    fall = -(np.interp(np.log(at) + 0.12, lg, l) - np.interp(np.log(at) - 0.12, lg, l)) / 0.24 / at
    return out, fall


def table(got):
    k = NEAR.size
    print("the plane less the almucantar, %, median over days; below the Sun | above it")
    print(" " * 22 + " ".join(f"{-v:+6g}" for v in NEAR) + " | " + " ".join(f"{v:+6g}" for v in np.r_[NEAR, FAR]))
    for band in aeronet.BANDS:
        for site in (None, *aeronet.AIR):
            d = np.array([q["d"] for q in got if q["band"] == band and site in (None, q["site"])])
            if len(d) > 4:
                m = 100 * np.nanmedian(d, 0)
                print(f"{band} {site or 'all':14}{len(d):4}" + " ".join(f"{v:+6.1f}" for v in m[:k]) + " | " + " ".join(f"{v:+6.1f}" for v in m[k:]))


def depends(got):
    """The mean of both sides within 3.5 to 6 degrees against everything it might depend on."""
    k = NEAR.size
    what = {
        "minutes between the scans": lambda q: abs(q["minutes"]),
        "Sun's zenith angle": lambda q: q["sza"][1],
        "how far the Sun moved": lambda q: abs(q["sza"][1] - q["sza"][0]),
        "depth": lambda q: q["depth"][1],
        "depth x air mass": lambda q: q["depth"][1] / np.cos(np.radians(q["sza"][1])),
        "change of depth": lambda q: abs(np.log(q["depth"][1] / q["depth"][0])),
        "Angstrom's exponent": lambda q: q["exponent"],
        "fall of the light, 1/degree": lambda q: np.mean(q["fall"][:k]),
        "unevenness of the almucantar": lambda q: np.mean(q["almucantar"]["uneven"][:4]),
        "below less above in the plane": lambda q: abs(np.nanmean(q["d"][:k]) - np.nanmean(q["d"][k : 2 * k])),
        "year": lambda q: float(q["time"][:4]),
    }
    for band in aeronet.BANDS:
        s = [q for q in got if q["band"] == band and np.isfinite(q["d"][: 2 * k]).all()]
        y = 100 * np.array([np.mean(q["d"][: 2 * k]) for q in s])
        home = np.array([q["site"] for q in s])
        inside = y - np.array([np.median(y[home == h]) for h in home])
        print(f"\n{band} nm, {len(s)} pairs of scans, median {np.median(y):+.1f} %. Rank correlation over all; within a site; medians of the lower, middle and upper third")
        for name, f in what.items():
            x = np.array([f(q) for q in s])
            ok = np.isfinite(x)
            low, high = np.percentile(x[ok], [33.3, 66.7])
            own = x - np.array([np.nanmedian(x[home == h]) for h in home])
            thirds = [y[ok & (x <= low)], y[ok & (x > low) & (x <= high)], y[ok & (x > high)]]
            print(f"  {name:32}{spearmanr(x[ok], y[ok])[0]:+.2f}  {spearmanr(own[ok], inside[ok])[0]:+.2f}   " + "  ".join(f"{np.median(z):+5.1f}" if z.size else "  -  " for z in thirds) + f"   (at {low:.3g} and {high:.3g})")


def causes(got):
    """What one number per scan explains of the difference within 20 degrees. Each is fitted alone, by least squares, equal weights.

    scale: the plane's radiance is wrong by a factor. along: it is pointed off along the plane. across: off to the side, or the
    light is spread by the field of view: true angle = sqrt(angle^2 + c^2). stretch: its angles are wrong in proportion.
    """
    want = np.r_[-NEAR, NEAR, FAR]
    use = np.abs(want) <= 20
    x, sign = np.abs(want)[use], np.sign(want)[use]
    print("\nshare of the difference within 20 degrees explained by one number a scan, and its median with the middle half")
    for band in aeronet.BANDS:
        for name, form in (("scale, %", lambda f: 100 * np.ones(x.size) / 100), ("along, degrees", lambda f: sign * f), ("across: c^2, square degrees", lambda f: f / (2 * x)), ("stretch, %", lambda f: f * x)):
            left = full = 0.0
            c = []
            for q in got:
                d = np.array(q["d"])[use]
                if q["band"] != band or not np.isfinite(d).all():
                    continue
                h = form(np.array(q["fall"])[use])
                b = h @ d / (h @ h)
                left, full = left + np.sum((d - b * h) ** 2), full + d @ d
                c.append(b)
            c = np.array(c) * (100 if "%" in name else 1)
            print(f"  {band} {name:30}{100 * (1 - left / full):4.0f} %   {np.median(c):+.3f} ({np.percentile(c, 25):+.3f} {np.percentile(c, 75):+.3f})")


def analyse(folder):
    got = [q for f in sorted(Path(folder).rglob("*.json")) for q in json.loads(f.read_text())]
    kept = []
    for q in got:
        r = pair(q)
        if r is not None and q["depth"][1] / np.cos(np.radians(q["sza"][1])) >= 0.2:
            kept.append(q | {"d": r[0], "fall": r[1]})
    print(len(got), "pairs of scans,", len(kept), "with depth x air mass from 0.2 on")
    table(kept)
    depends(kept)
    causes(kept)


if __name__ == "__main__" and sys.argv[1] == "all":
    analyse(sys.argv[2])
elif __name__ == "__main__":
    folder, path, to, site = sys.argv[2:6]
    days, _ = aeronet.days(folder, site)
    rows = truth.rows(folder, site)
    if sys.argv[1] == "later":
        zenith = "Solar_Zenith_Angle_for_Measurement_Start(Degrees)"
        last = [max(t for t in rows if t.date() == d["time"].date()) for d in days]
        last = [t for t, d in zip(last, days) if (t - d["time"]).total_seconds() > 3 * 3600 and aeronet.SUN[0] <= rows[t][zenith] <= aeronet.SUN[1] and "own" in rows[t]]
        days = [q for q in (aeronet.day(folder, site, t)[0] for t in last) if q]
    with ProcessPoolExecutor(int(os.environ.get("CORES", os.cpu_count()))) as pool:
        got = [q for part in pool.map(one, [(folder, path, d, rows[d["time"]]) for d in days if d["time"] in rows]) for q in part]
    Path(to).mkdir(exist_ok=True)
    (Path(to) / f"{site}.json").write_text(json.dumps(got))
    print(site, len(days), "days,", len(got), "pairs of scans")
