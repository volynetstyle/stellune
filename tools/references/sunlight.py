# Rebuild with uv run --python 3.13 tools/references/sunlight.py from the repository root.
# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy==2.2.6"]
# ///
"""Independent reference of light in air that bends it: sunlight inside it (src/physics/sunlight.ts) and what comes to the
eye (rayMap in src/physics/refraction.ts).

The program goes through shells by closed formulas and Bouguer's invariant. Here the equation of a ray,
d(n t)/ds = grad n, is followed step by step (Runge-Kutta 4) through the smooth column of the program, out of the air to
the place of the sky it comes from. Bouguer's invariant is used once, to find the ray that grazes the ground.
"""
import json
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

air = json.loads(subprocess.check_output(["node", "--experimental-strip-types", "--input-type=module", "-e", """
import { localEarthRadius } from './src/astro/earth.ts';
import { atmosphereProfile, bandCoefficients, CLEAR_SKY } from './src/physics/atmosphere.ts';
import { AIR_REFRACTIVITY } from './src/physics/spectralData.ts';
const { topKm, table } = atmosphereProfile(CLEAR_SKY), c = bandCoefficients(CLEAR_SKY);
console.log(JSON.stringify({
  radiusKm: localEarthRadius(45), topKm, table: [...table], refractivity: AIR_REFRACTIVITY,
  extinction: [[...c.rayleigh], [...c.aerosol], [...c.ozone]],
}));
"""]))

HEIGHTS = [0, 0.3, 1, 2.2, 2.5, 5, 9, 12.5, 14, 20, 30, 45, 70, 110, 160]  # km; the haze ends in a step at 2 and at 12
ANGLES = [20, 60, 80, 87, 89, 89.5, 90, 90.25, 90.5, 90.75, 91, 91.5, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105]
BANDS = [0, 3, 6, 10, 15]
EYES = [0, 2.635]  # km
ELEVATIONS = [-1, 0, 0.25, 0.5, 1, 2, 3, 5, 10, 20, 45, 90]  # degrees, where a ray is seen; the first from the mountain only
DISC = 0.26656  # degrees, the radius of the Sun from 1 au
STEP = 0.5  # km

radius, top = air["radiusKm"], air["topKm"]
z = np.arange(0, top, 0.005)
sample = np.sqrt(z / top) * (len(air["table"]) // 4 - 1)  # the column is given at even steps of the root of the height
density, haze, ozone = (np.interp(sample, np.arange(len(air["table"]) // 4), air["table"][c::4]) for c in range(3))
slope = np.gradient(density, z)
beyond = lambda table: lambda h: np.interp(h, z, table, right=0)
density, slope, haze, ozone = map(beyond, (density, slope, haze, ozone))


def traced(height, up, refractivity):
    """The direction a ray leaves the air in and what it meets of the three constituents. up: from the vertical, radians."""
    n = 1 + refractivity * density(height)
    y = np.array([0 * up, radius + height + 0 * up, n * np.sin(up), n * np.cos(up), 0 * up, 0 * up, 0 * up])

    def change(y):
        r = np.hypot(y[0], y[1])
        h = r - radius
        ratio = density(h)
        index, pull = 1 + refractivity * ratio, refractivity * slope(h) / r
        return np.array([y[2] / index, y[3] / index, pull * y[0], pull * y[1], ratio, haze(h), ozone(h)])

    while np.any(np.hypot(y[0], y[1]) < radius + top):
        a = change(y)
        b = change(y + 0.5 * STEP * a)
        c = change(y + 0.5 * STEP * b)
        d = change(y + STEP * c)
        y += STEP / 6 * (a + 2 * b + 2 * c + d)
    return np.arctan2(y[2], y[3]), y[4:]


cuts = np.linspace(-1, 1, 65)
share = np.diff((np.arcsin(cuts) + cuts * np.sqrt(1 - cuts**2)) / np.pi)


def light(height):
    """[angles, bands] over the light above the air, on a surface that faces the true place of the Sun."""
    out = np.zeros((len(ANGLES), len(BANDS)))
    for b, band in enumerate(BANDS):
        refractivity = air["refractivity"][band]
        n, ground = (1 + refractivity * density(h) for h in (height, 0))
        last = np.pi - np.arcsin(ground * radius / (n * (radius + height))) if height else 0.5 * np.pi
        seen = np.r_[np.radians(np.arange(0.25, 75, 0.5)), np.linspace(np.radians(75), last, 1200)]
        true, met = traced(height, seen, refractivity)
        assert np.all(np.diff(true) > 0), "two rays come from one place of the sky"
        # Radiance over n^2 is kept, and what is seen counts by its size there, and by its slant to the true place.
        lit = n**2 * np.exp(-sum(e[band] * m for e, m in zip(air["extinction"], met))) * np.sin(seen) / np.sin(true)
        total = np.r_[0, np.cumsum(0.5 * (lit[1:] + lit[:-1]) * np.diff(seen))]
        at = np.interp(np.radians(np.array(ANGLES)[:, None] + DISC * cuts), true, total)
        out[:, b] = np.diff(at, axis=1) / np.radians(DISC * np.diff(cuts)) @ share
    return np.round(out, 6).tolist()


def eye(height):
    """[elevations, bands]: the optical depth along the ray of each band, and the spreading of the light of a small source."""
    elevations = [e for e in ELEVATIONS if e >= 0 or height]
    # The zenith itself has no place beside it to compare with.
    seen = np.radians(90 - np.array(elevations, dtype=float)).clip(1e-3)
    depth, spread = np.zeros((2, len(elevations), len(BANDS)))
    for b, band in enumerate(BANDS):
        refractivity = air["refractivity"][band]
        step = 5e-4
        (less, _), (true, met), (more, _) = (traced(height, seen + s, refractivity) for s in (-step, 0, step))
        depth[:, b] = sum(e[band] * m for e, m in zip(air["extinction"], met))
        # Radiance over n^2 is kept: the light goes with the size it is seen in.
        spread[:, b] = (1 + refractivity * density(height)) ** 2 * np.sin(seen) * 2 * step / (np.sin(true) * (more - less))
    return {"heightKm": height, "elevationsDeg": elevations, "depth": np.round(depth, 6).tolist(), "spread": np.round(spread, 6).tolist()}


if __name__ == "__main__":
    with ProcessPoolExecutor() as pool:
        eyes = pool.map(eye, EYES)
        lights = list(pool.map(light, HEIGHTS))
    Path("tests/fixtures/sunlight.json").write_text(
        json.dumps({"heightsKm": HEIGHTS, "anglesDeg": ANGLES, "bands": BANDS, "light": lights, "eyes": list(eyes)}) + "\n"
    )
