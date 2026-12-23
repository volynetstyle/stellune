"""A form against the measured sky: errors by ring, their uncertainty and the verdicts of section 7.3."""

import aeronet
import numpy as np
import outside
import skylight

RINGS = ((3.2, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 180.1))
LAMP, SUN, TRANSPORT = 0.03, 0.02, 0.01
LIMIT = 0.05


def points(scan):
    """The two sides of an almucantar put together: view zenith, azimuth, angle to the Sun, radiance, unevenness."""
    z = scan["sza"]
    side, angle, l = np.sign(scan["position"]), np.abs(scan["angle"]), scan["radiance"]
    out = []
    for p in np.unique(np.abs(scan["position"])):
        i = np.abs(scan["position"]) == p
        a, b = l[i & (side > 0)], l[i & (side < 0)]
        if p == 180:
            a = b = l[i]
        a, b = a[np.isfinite(a)], b[np.isfinite(b)]
        g = np.nanmean(angle[i]) if np.isfinite(angle[i]).any() else np.nan
        if not a.size or not b.size or not np.isfinite(g) or g < RINGS[0][0]:
            continue
        a, b = np.log(a).mean(), np.log(b).mean()
        s, c = np.sin(np.radians(z)), np.cos(np.radians(z))
        azimuth = np.degrees(np.arccos(np.clip((np.cos(np.radians(g)) - c * c) / (s * s), -1, 1)))
        out.append((z, azimuth, g, np.exp((a + b) / 2), abs(a - b) / 2))
    return np.array(out).reshape(-1, 5).T


def plane(scan):
    """The principal plane: positive positions lie above the Sun."""
    view = scan["sza"] - scan["position"]
    ok = np.isfinite(scan["radiance"]) & (np.abs(scan["position"]) >= RINGS[0][0]) & (np.abs(view) < 78)
    v = view[ok]
    return np.array([np.maximum(np.abs(v), 0.01), np.where(v >= 0, 0.0, 180.0), np.abs(scan["position"][ok]), scan["radiance"][ok], 0 * v])


def surroundings(day, band, scan, row):
    """What every form is given alike: Sun, air, gases, ground."""
    sun = day["sun"][1]
    nm = 1000 * scan["um"]
    return dict(
        sun=outside.sun(nm, scan["time"].timetuple().tm_yday),
        air=outside.air(nm, sun["Site_Elevation(m)"]),
        gas=outside.gases(nm, sun["Ozone(Dobson)"] if np.isfinite(sun["Ozone(Dobson)"]) else 300.0, sun["NO2(Dobson)"] if np.isfinite(sun["NO2(Dobson)"]) else 0.2),
        ground=row[f"Surface_Albedo[{band}m]"],
        depth=sun[f"AOD_{band}nm"],
        mass=1 / np.cos(np.radians(scan["sza"])),
    )


def errors(given, albedo, greek, seen, sza, height=2000.0, depth=None):
    """Per ring: mean of ln(predicted / measured), its uncertainty, whether the aerosol can be seen. None where nothing was measured."""
    v, a, g, l, uneven = seen
    depth = given["depth"] if depth is None else depth
    sky = lambda d=depth, ground=given["ground"]: given["sun"] * skylight.sky(given["air"], given["gas"], d, albedo, greek, ground, sza, v, a, height)
    base = sky()
    more = np.log(sky(d=depth + 0.01 / given["mass"]) / base)
    ground = np.log(sky(ground=given["ground"] + 0.05) / base)
    clean = given["sun"] * skylight.sky(given["air"], given["gas"], 1e-6, albedo, greek, given["ground"], sza, v, a, height)
    # pointing: 0.1 degree along the scan, by the slope of the predicted brightness between angles at least 0.3 apart
    step = np.unique(np.round(g / 0.3)) * 0.3
    line = np.array([np.log(base[np.abs(g - q) <= 0.1501]).mean() for q in step])
    point = 0.1 * np.interp(g, step, np.abs(np.gradient(line, step))) if step.size > 2 else 0 * g
    e = np.log(base / l)
    out = []
    for lo, hi in RINGS:
        m = (g >= lo) & (g < hi)
        if not m.any():
            out.append(None)
            continue
        u = np.sqrt(LAMP**2 + SUN**2 + TRANSPORT**2 + more[m].mean() ** 2 + ground[m].mean() ** 2 + point[m].mean() ** 2 + uneven[m].mean() ** 2)
        out.append((e[m].mean(), u, bool(abs(np.log(l[m] / clean[m]).mean()) > 2 * u)))
    return out


def verdict(e, u, site, draws=4000):
    """Section 7.3 for one cell."""
    e, u, site = map(np.asarray, (e, u, site))
    if e.size == 0:
        return dict(days=0, verdict="INCONCLUSIVE")
    rng = np.random.default_rng(1)
    groups = [np.flatnonzero(site == s) for s in np.unique(site)]
    medians = [np.median(e[np.concatenate([rng.choice(g, g.size) for g in groups])]) for _ in range(draws)]
    lo, hi = np.percentile(medians, [5, 95])
    spread = np.mean(np.abs(e) < 2 * u)
    if e.size < 30:
        word = "INCONCLUSIVE"
    elif lo > LIMIT or hi < -LIMIT or spread < 0.9:
        word = "FAIL"
    elif lo > -LIMIT and hi < LIMIT:
        word = "PASS"
    else:
        word = "UNDECIDED"
    return dict(days=int(e.size), median=float(np.median(e)), low=float(lo), high=float(hi), spread=float(spread), u=float(np.median(u)), verdict=word)
