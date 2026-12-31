# Reference apparent places of stars from astropy (ERFA, the IAU SOFA library) -> tests/fixtures/stars.json.
#
#   python -m pip install astropy        (in any virtual environment)
#   python tools/references/stars.py
#
# Inputs are this project's own star records (the survey tiles in public/data/sky: J2000 ICRS direction, proper motion as a
# tangent vector, parallax), so only the transformation is compared: space motion from J2000, parallax, light
# deflection, aberration, IAU 2006/2000A precession-nutation, IERS UT1 and polar motion, topocentric horizon, no
# refraction. astropy downloads IERS Bulletin A for UT1 - UTC and the pole; both are written to the fixture.
import json
import math
from pathlib import Path

import astropy.units as u
import numpy as np
from astropy.coordinates import AltAz, EarthLocation, SkyCoord
from astropy.time import Time
from astropy.utils import iers

root = Path(__file__).resolve().parents[2]
SITES = {
    "kyiv": (50.4501, 30.5234, 179.0),
    "quito": (-0.1807, -78.4678, 2850.0),
    "tromso": (69.6492, 18.9553, 10.0),
}
INSTANTS = ["2026-01-15T03:17:00", "2026-05-23T16:51:00", "2026-08-28T22:00:00", "2026-11-30T13:58:00"]

# The survey levels down to V 9 (src/astro/survey.ts): each tile's stars file is count x 9 float32 records.
sky = root / "public/data/sky"
ids, rows = [], []
for catalogue in ("hyg", "gaia"):
    manifest = json.loads((sky / f"{catalogue}.json").read_text(encoding="utf-8"))
    for k, level in enumerate(manifest["levels"]):
        if level["minV"] >= 9.0:
            continue
        for pixel, first, count, *_ in level["tiles"]:
            raw = (sky / f"{catalogue}/L{k}/{pixel}.bin").read_bytes()
            rows.append(np.frombuffer(raw, dtype="<f4", count=count * 9).reshape(count, 9))
            ids.extend(range(first, first + count))
ids = np.array(ids)
records = np.concatenate(rows).astype(np.float64)
named = json.loads((root / "tools/data/sky/star-ids.json").read_text(encoding="utf-8"))["stars"]

# The brightest stars, Polaris (near the pole), and the fastest proper motions among the naked-eye and binocular stars.
mu = np.linalg.norm(records[:, 3:6], axis=1)
brightest = [int(i) for i in np.argsort(records[:, 7], kind="stable")[:25]]
row_of = {int(star): k for k, star in enumerate(ids)}
polaris = [row_of[row[0]] for row in named if row[1] == "Polaris"]
fastest = [int(i) for i in np.argsort(-np.where(records[:, 7] < 9.0, mu, 0))[:8]]
chosen = sorted(set(brightest + polaris + fastest))

ux, uy, uz = records[chosen, 0], records[chosen, 1], records[chosen, 2]
norm = np.sqrt(ux * ux + uy * uy + uz * uz)
ra, dec = np.arctan2(uy, ux), np.arcsin(uz / norm)
m = records[chosen, 3:6]
e_ra = np.stack([-np.sin(ra), np.cos(ra), np.zeros_like(ra)], axis=1)
e_dec = np.stack([-np.sin(dec) * np.cos(ra), -np.sin(dec) * np.sin(ra), np.cos(dec)], axis=1)
mas_per_rad = 180 / math.pi * 3600e3
pm_ra_cosdec = np.sum(m * e_ra, axis=1) * mas_per_rad
pm_dec = np.sum(m * e_dec, axis=1) * mas_per_rad
parallax_mas = records[chosen, 6] * mas_per_rad
distance_pc = np.where(parallax_mas > 0, 1000 / np.maximum(parallax_mas, 1e-9), 1e9)

catalogue = SkyCoord(
    ra=ra * u.rad, dec=dec * u.rad, distance=distance_pc * u.pc,
    pm_ra_cosdec=pm_ra_cosdec * u.mas / u.yr, pm_dec=pm_dec * u.mas / u.yr, radial_velocity=0 * u.km / u.s,
    frame="icrs", obstime=Time("J2000", scale="tt"),
)

table = iers.IERS_Auto.open()
sites = {}
for site_name, (lat, lon, height) in SITES.items():
    location = EarthLocation.from_geodetic(lon * u.deg, lat * u.deg, height * u.m)
    samples = []
    for utc in INSTANTS:
        t = Time(utc, scale="utc")
        moved = catalogue.apply_space_motion(new_obstime=t)
        altaz = moved.transform_to(AltAz(obstime=t, location=location, pressure=0 * u.hPa))
        xp, yp = table.pm_xy(t)
        samples.append({
            "utc": utc + "Z",
            "earthRotation": {"dut1": float(t.delta_ut1_utc), "xpArcsec": float(xp.to_value(u.arcsec)), "ypArcsec": float(yp.to_value(u.arcsec))},
            "stars": [{"id": int(ids[i]), "azimuthDeg": float(a), "elevationDeg": float(e)}
                      for i, a, e in zip(chosen, altaz.az.deg, altaz.alt.deg)],
        })
    sites[site_name] = {"site": {"latitudeDeg": lat, "longitudeDeg": lon, "heightKm": height / 1000}, "samples": samples}

out = root / "tests/fixtures/stars.json"
out.write_text(json.dumps({
    "source": f"astropy (ERFA) apparent places, IERS {type(table).__name__}",
    "conventions": "Airless topocentric azimuth (from north toward east) and elevation, degrees, of the survey stars "
                   "(public/data/sky) with id; earthRotation as used by astropy (UT1 - UTC s, pole arcsec).",
    "sites": sites,
}, indent=1), encoding="utf-8")
print(f"{out}: {len(chosen)} stars x {len(SITES)} sites x {len(INSTANTS)} instants")
