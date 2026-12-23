"""Section 8: the constants of A1, A1alpha and A2 from the training sites.

usage: train.py days <aeronet folder> <spheroids.npz> <days.npz>       the reference skies
       train.py fit <days.npz> <spheroids.npz> <form> <start> <out.json>
"""

import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import aeronet
import forms
import numpy as np
import outside
import skylight
import spheroids
import transfer
import truth
from scipy.stats import qmc

BANDS = (440, 550, 675)
STREAMS, MOMENTS = 16, 600
EDGE = np.array([0, 0.5, 1, 2, 3, 5, 8, 14, 100]) * 1000.0
RINGS = ((3.2, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 180.1))
# angles to the Sun at which the skies are compared: along the almucantar, and in the principal plane above and beyond the Sun
ALONG = np.array([3.5, 4.5, 5.5, 7, 9, 12, 16, 21, 27, 35, 45, 60, 75, 90, 105, 118, 130, 145])
ABOVE = np.array([4, 7, 12, 20, 28, 40, 55, 70, 85, 100, 115, 125, 135])
HEIGHT = 2000.0  # of the full description
STARTS = 32
FORMS = {"A1": forms.a1, "A1a": forms.a1, "A2": forms.a2}


def directions(sza):
    s = np.radians(sza)
    a = ALONG[ALONG < 2 * sza]
    az = np.degrees(np.arccos(np.clip((np.cos(np.radians(a)) - np.cos(s) ** 2) / np.sin(s) ** 2, -1, 1)))
    v = sza - ABOVE
    v = v[v > -75]
    return np.r_[np.full(a.size, sza), np.maximum(np.abs(v), 0.01)], np.r_[az, np.where(v >= 0, 0.0, 180.0)], np.r_[a, ABOVE[: v.size]]


def quick():
    """The engine as training uses it: both sides of the comparison with the same settings."""
    skylight.STREAMS, skylight.MOMENTS, skylight.EDGE = STREAMS, MOMENTS, EDGE
    skylight.AIR = transfer.rayleigh(0.0279, MOMENTS)


def bright(day, b, depth, albedo, p, height):
    v, a, _ = directions(day["sza"])
    greek = transfer.moments(p[:1], spheroids.ANGLES, MOMENTS)
    return np.log(skylight.plain(day["air"][b], day["gas"][b], depth, albedo, greek, day["ground"][b], day["sza"], v, a, height, streams=STREAMS))


def reference(job):
    folder, path, site = job
    quick()
    table = truth.Spheroids(path)
    rows, out = aeronet.full(folder, site), []
    for d in aeronet.days(folder, site)[0]:
        row, sun = rows[d["time"]], d["sun"][1]
        q = lambda name, alt: sun[name] if np.isfinite(sun[name]) else alt
        tau = np.array([sun[f"AOD_{w}nm"] for w in forms.DEPTHS])
        day = dict(site=site, time=str(d["time"]), sza=d["almucantar"][0]["sza"], tau=tau.tolist(), air=[], gas=[], ground=[], sky=[])
        w = np.log(forms.DEPTHS)
        for b, nm in enumerate(BANDS):
            day["air"].append(float(outside.air(nm, sun["Site_Elevation(m)"])))
            day["gas"].append(float(outside.gases(nm, q("Ozone(Dobson)", 300.0), q("NO2(Dobson)", 0.2))))
            day["ground"].append(float(np.interp(nm, (440, 675), (row["Surface_Albedo[440m]"], row["Surface_Albedo[675m]"]))))
            ext, sca, p = truth.particles(row, table, nm)
            # the depth is that of the direct Sun; between its bands the retrieval's own curve, brought to them
            own = [truth.particles(row, table, x)[0] for x in (440, 675)] if nm == 550 else None
            depth = ext * np.exp(np.interp(np.log(nm), w[:2], np.log(tau[:2] / own))) if own else tau[forms.DEPTHS.index(nm)]
            day["sky"].append(bright(day, b, depth, sca / ext, p, HEIGHT).tolist())
        out.append(day)
    return out


def weights(days):
    """Each air the same, each ring of a day the same, each band the same."""
    count = {}
    for d in days:
        count[aeronet.AIR[d["site"]]] = count.get(aeronet.AIR[d["site"]], 0) + 1
    out = []
    for d in days:
        g = directions(d["sza"])[2]
        ring = np.array([next(i for i, (lo, hi) in enumerate(RINGS) if lo <= x < hi) for x in g])
        w = 1 / np.bincount(ring, minlength=6)[ring] / np.unique(ring).size
        out.append(np.tile(w / count[aeronet.AIR[d["site"]]] / len(count) / len(BANDS), len(BANDS)))
    return np.concatenate(out)


def bounds(form):
    lo, hi = forms.LOW.copy(), forms.HIGH.copy()
    lo, hi = np.where(forms.LOG, np.log(lo), lo), np.where(forms.LOG, np.log(hi), hi)
    if form != "A2":
        lo, hi = np.r_[lo, forms.MIX[0]], np.r_[hi, forms.MIX[1]]
    if form == "A1a":
        lo, hi = np.r_[lo, forms.SLOPE[0]], np.r_[hi, forms.SLOPE[1]]
    return lo, hi


def constants(x):
    c = np.array(x, float)
    c[:11] = np.where(forms.LOG, np.exp(c[:11]), c[:11])
    c[:11] = forms.inside(c[:11])
    return c


_days = _kinds = None


def ready(days, path):
    global _days, _kinds
    quick()
    _days, _kinds = days, forms.Kinds(truth.Spheroids(path))


def some(job):
    """The errors of ln(radiance) for some of the days."""
    form, x, which = job
    c = constants(x)
    out = []
    for i in which:
        d = _days[i]
        for b, nm in enumerate(BANDS):
            depth, albedo, p = FORMS[form](_kinds, c, d["tau"], nm)
            out.append(bright(d, b, depth, albedo, p, 1000 * c[10]) - np.array(d["sky"][b]))
    return np.concatenate(out)


def fit(days, path, form, start, cores, seconds=1500):
    """Levenberg-Marquardt within limits. The first look is at every fifth day, the last at all."""
    lo, hi = bounds(form)
    # the same 32 points for all: 13 columns, of which each form takes the first that it needs
    u = qmc.Sobol(13, seed=20261223).random(STARTS)[start][: lo.size]
    begin = time.time()
    with ProcessPoolExecutor(cores, initializer=ready, initargs=(days, path)) as pool:
        def run(points, which):
            parts = np.array_split(np.array(which), cores)
            jobs = [(form, lo + (hi - lo) * q, p) for q in points for p in parts]
            got = list(pool.map(some, jobs))
            return [np.concatenate(got[i * cores : (i + 1) * cores]) for i in range(len(points))]

        for which, rounds, small in ((list(range(0, len(days), 5)), 60, 1e-3), (list(range(len(days))), 25, 1e-4)):
            s = np.sqrt(weights([days[i] for i in which]))
            r = run([u], which)[0] * s
            cost, damp = r @ r, 1e-2
            for n in range(rounds):
                h = np.where(u > 0.5, -0.01, 0.01)
                j = np.array([(q * s - r) / h[k] for k, q in enumerate(run([u + h[k] * (np.arange(u.size) == k) for k in range(u.size)], which))]).T
                a, g = j.T @ j, j.T @ r
                better = False
                tries = [damp * f for f in (0.1, 1, 10, 100)]
                points = []
                for t in tries:
                    free = ~(((u <= 0) & (g > 0)) | ((u >= 1) & (g < 0)))
                    step = np.zeros(u.size)
                    aa = a[np.ix_(free, free)]
                    step[free] = -np.linalg.solve(aa + t * np.diag(np.diag(aa) + 1e-9), g[free])
                    points.append(np.clip(u + np.clip(step, -0.25, 0.25), 0, 1))
                errors = [q * s for q in run(points, which)]
                costs = [q @ q for q in errors]
                k = int(np.argmin(costs))
                if costs[k] < cost:
                    gain = 1 - costs[k] / cost
                    u, r, cost, damp, better = points[k], errors[k], costs[k], max(tries[k], 1e-6), gain > small
                else:
                    damp *= 100
                    better = damp < 1e4
                print(f"{form} {start} {len(which)} days, round {n}: {100 * np.sqrt(cost):.3f} %  {time.time() - begin:.0f} s", flush=True)
                if not better or time.time() - begin > seconds:
                    break
    return dict(form=form, start=start, error=float(np.sqrt(cost)), constants=constants(lo + (hi - lo) * u).tolist(), at_limit=[int(i) for i in np.flatnonzero((u < 1e-3) | (u > 1 - 1e-3))], days=len(days), seconds=round(time.time() - begin))


if __name__ == "__main__":
    cores = int(os.environ.get("CORES", os.cpu_count()))
    if sys.argv[1] == "days":
        folder, path, to = sys.argv[2:5]
        with ProcessPoolExecutor(cores) as pool:
            got = [d for part in pool.map(reference, [(folder, path, s) for s in aeronet.AIR]) for d in part]
        with open(to, "w") as f:
            json.dump(got, f)
        print(len(got), "days")
    else:
        with open(sys.argv[2]) as f:
            days = json.load(f)
        got = fit(days, sys.argv[3], sys.argv[4], int(sys.argv[5]), cores)
        with open(sys.argv[6], "w") as f:
            json.dump(got, f)
        print(json.dumps(got))
