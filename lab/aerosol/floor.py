"""F, the floor without any form (section 7.2): how far apart are two skies whose three depths are the same.

usage: floor.py <aeronet folder> <spheroids.npz> <out.json> [site ...]
       floor.py repeat <aeronet folder> <spheroids.npz> <out.json> [site ...]

Whatever is computed from the three depths gives one answer for both days of a pair. If their skies are 2 delta apart, one of the
two errors is at least delta. The second day's particles are given the depths of the first, so that only their kind differs.

PART=k/n in the environment computes every n-th pair from the k-th; the pairs themselves are always made from all the days.
OPTICS=table takes the phase functions and albedos of the table in the place of AERONET's (CRITERION.md); the pairs stay the same.

"repeat" is the control, and not a part of the pre-registration: the same for two retrievals of ONE station within 90 minutes. There
the air has changed little, so it holds the noise of the retrieval and what the hour itself did. It is shown beside F and never taken from it.
"""

import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import aeronet
import forms
import numpy as np
import outside
import skylight
import spheroids
import train
import transfer
import truth

SUNS = (60, 30, 15, 5)
BANDS = np.loadtxt(aeronet.HERE / "bands.csv", delimiter=",")
TABLE = os.environ.get("OPTICS", "aeronet") == "table"
AIR, GAS, GROUND = 0.0, (300.0, 0.2), 0.1  # the same surroundings for all: sea level, a common ozone, a middling ground


def gather(job):
    """The days of a site: their depths, air mass and everything about their particles."""
    folder, site = job
    rows, out = truth.rows(folder, site), []
    for d in aeronet.days(folder, site)[0]:
        sun = d["sun"][1]
        out.append(dict(site=site, time=d["time"], row=rows[d["time"]], tau=np.array([sun[f"AOD_{w}nm"] for w in forms.DEPTHS]), mass=1 / np.cos(np.radians(d["almucantar"][0]["sza"]))))
    return out


def pairs(days):
    """Each day once, two stations, in the order of SHA-256; the depths agree within 0.01 / air mass."""
    order = sorted(range(len(days)), key=lambda i: aeronet.order(days[i]["site"], days[i]["time"].date()))
    free, out = set(order), []
    for i in order:
        if i not in free:
            continue
        for j in order:
            a, b = days[i], days[j]
            if j != i and j in free and a["site"] != b["site"] and np.all(np.abs(a["tau"] - b["tau"]) <= 0.01 / max(a["mass"], b["mass"])):
                free -= {i, j}
                out.append((i, j))
                break
    return out


def repeats(job, count=10):
    """Of a site: one pair of neighbouring retrievals a day, depths alike by the same rule, in the order of SHA-256."""
    folder, site = job
    rows = truth.rows(folder, site)
    good = {}
    for d in aeronet.candidates(folder, site):
        good[d.date()] = [t for t in rows if t.date() == d.date()]
    out = []
    for day, times in good.items():  # already in order
        for s, t in zip(sorted(times), sorted(times)[1:]):
            two = []
            for q in (s, t):
                r = rows[q]
                tau = np.array([r[f"AOD_Coincident_Input[{w}nm]"] for w in forms.DEPTHS])
                two.append(dict(site=site, time=q, row=r, tau=tau, mass=1 / np.cos(np.radians(r["Solar_Zenith_Angle_for_Measurement_Start(Degrees)"]))))
            a, b = two
            if (t - s).total_seconds() < 5400 and all("own" in q["row"] for q in two) and np.all(np.abs(a["tau"] - b["tau"]) <= 0.01 / max(a["mass"], b["mass"])):
                out.append((a, b))
                break
        if len(out) == count:
            break
    return out


_table = None


def ready(path):
    global _table
    _table = truth.Spheroids(path)


def directions(sza):
    v, a, g = train.directions(sza)
    keep = g < min(2 * sza, 180)
    return v[keep], a[keep], g[keep]


def compare(job):
    """ln(L1 / L2) / 2 and half the distance in u'v' of a pair: [Sun, band, direction]."""
    a, b = (d | {"row": truth.measure({k: v for k, v in d["row"].items() if not (TABLE and k == "own")}, _table)} for d in job)
    out = []
    for up in SUNS:
        sza = 90 - up
        v, az, g = directions(sza)
        skies = np.empty((2, len(BANDS), v.size))
        for w, nm in enumerate(BANDS[:, 0]):
            depth = truth.depth(a["row"], a["tau"], _table, nm)
            for k, d in enumerate((a, b)):
                ext, sca, p = truth.particles(d["row"], _table, nm)
                greek = transfer.moments(p, spheroids.ANGLES, skylight.MOMENTS)
                skies[k, w] = skylight.sky(outside.air(nm, AIR), outside.gases(nm, *GAS), depth, sca / ext, greek, GROUND, sza, v, az)
        c = np.einsum("cw,kwd->kcd", BANDS[:, 2:].T * BANDS[:, 1], skies)
        s = c[:, 0] + 15 * c[:, 1] + 3 * c[:, 2]
        uv = np.stack([4 * c[:, 0] / s, 9 * c[:, 1] / s])
        out.append(dict(sun=up, angle=g.tolist(), light=(np.log(skies[0] / skies[1]) / 2).tolist(), luminance=(np.log(c[0, 1] / c[1, 1]) / 2).tolist(), colour=(np.hypot(*(uv[:, 0] - uv[:, 1])) / 2).tolist()))
    return out


if __name__ == "__main__":
    again = sys.argv[1] == "repeat"
    folder, path, to, *sites = sys.argv[1 + again :]
    sites = sites or list(aeronet.AIR)
    cores = int(os.environ.get("CORES", os.cpu_count()))
    with ProcessPoolExecutor(cores, initializer=ready, initargs=(path,)) as pool:
        if again:
            two = [p for part in pool.map(repeats, [(folder, s) for s in sites]) for p in part]
            days = [d for p in two for d in p]
            found = [(2 * k, 2 * k + 1) for k in range(len(two))]
        else:
            days = [d for part in pool.map(gather, [(folder, s) for s in sites]) for d in part]
            found = pairs(days)
        print(len(days), "days,", len(found), "pairs; depth at 440 nm:", np.round(np.percentile([days[i]["tau"][0] for i, _ in found], [5, 50, 95]), 2), flush=True)
        k, n = map(int, os.environ.get("PART", "0/1").split("/"))
        found = found[k::n]
        got = list(pool.map(compare, [(days[i], days[j]) for i, j in found]))
    with open(to, "w") as f:
        json.dump([dict(first=[days[i]["site"], str(days[i]["time"])], second=[days[j]["site"], str(days[j]["time"])], tau=days[i]["tau"].tolist(), skies=q) for (i, j), q in zip(found, got)], f)
    print("share of delta above 5 % and its 95th percentile, over pairs, directions and bands of 392 to 692 nm; colour: above 0.004, 95th percentile")
    print(f"{'Sun':>5}" + "".join(f"{lo:g}-{min(hi, 180):g}".rjust(16) for lo, hi in train.RINGS))
    for n, up in enumerate(SUNS):
        light, colour = "", ""
        for lo, hi in train.RINGS:
            e, u = [], []
            for q in got:
                g = np.array(q[n]["angle"])
                m = (g >= lo) & (g < hi)
                e.append(np.abs(np.array(q[n]["light"])[:13][:, m]).ravel())
                u.append(np.array(q[n]["colour"])[m])
            e, u = np.concatenate(e), np.concatenate(u)
            light += (f"{100 * np.mean(e > 0.05):3.0f} %  {100 * np.percentile(e, 95):5.1f} %" if e.size else "-").rjust(16)
            colour += (f"{100 * np.mean(u > 0.004):3.0f} %  {np.percentile(u, 95):.4f}" if u.size else "-").rjust(16)
        print(f"{up:5}{light}\n{'':5}{colour}")
