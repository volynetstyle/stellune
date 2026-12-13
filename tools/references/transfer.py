# Rebuild with uv run --python 3.13 tools/references/transfer.py from the repository root.
# /// script
# requires-python = ">=3.13"
# dependencies = ["PythonicDISORT==1.6", "numpy==2.2.6", "scipy==1.15.3", "threadpoolctl==3.6.0"]
# ///
"""Independent scalar discrete ordinates and spherical refraction references."""
import warnings
import json
import subprocess
from math import cos, exp, pi, radians, sqrt
from pathlib import Path

import numpy as np
from PythonicDISORT import pydisort
from scipy.integrate import quad
from scipy.interpolate import CubicSpline
from scipy.optimize import brentq
from threadpoolctl import threadpool_limits

warnings.simplefilter("error", np.exceptions.ComplexWarning)

# Share the measured cross sections, band solar fluxes, albedo and ephemeris.
# All density, optical depth, phase moments, transport and camera rays below are independent.
data = json.loads(subprocess.check_output(["node", "--experimental-transform-types", "--input-type=module", "-e", """
import * as bands from './src/physics/spectralData.ts';
import { LANDSCAPE_ALBEDO } from './src/physics/atmosphere.ts';
import { loadEphemeris } from './tests/helpers.ts';
import { observeSky } from './src/astro/sky.ts';
import { instant } from './src/astro/time.ts';
const e = loadEphemeris(), sun = {};
for (const hour of [8, 12]) {
  const t = Date.UTC(2026, 5, 21, hour);
  await e.prepare(instant(t).tdbSec);
  const s = observeSky(e, {latitude:45,longitude:0,height:0},t).sun;
  sun[hour] = [...s.direction, s.distanceKm / 149597870.7];
}
console.log(JSON.stringify({...bands, LANDSCAPE_ALBEDO, sun}));
"""]))

# U.S. Standard Atmosphere 1976, lower layers. Geopotential height and analytic
# power/exponential pressure on each interval instead of pressure marching.
R = 6356.766
bases = (0, 11, 20, 32, 47, 51, 71, 84.852)
lapses = (-6.5, 0, 1, 2.8, 0, -2.8, -2, 0)
interfaces = [R * h / (R - h) for h in bases[1:]]


def density(z):
    h = R * z / (R + z)
    t, p = 288.15, 1.
    for i, lapse in enumerate(lapses):
        dh = min(h, bases[i+1] if i < 7 else h) - bases[i]
        t1 = t + lapse * dh
        p *= (t1 / t)**(-34.1632 / lapse) if lapse else exp(-34.1632 * dh / t)
        if h <= bases[min(i+1, 7)] or i == 7:
            ratio = p * 288.15 / t1
            return ratio, -ratio * (34.1632 + lapse) / t1 * (R / (R + z))**2
        t = t1


def bending(height, angle, band):
    # Bouguer's invariant, integrate -tan(Z) d ln n in altitude (km).
    # Squared altitude offset resolves the tangent singularity on either leg.
    n0 = data["AIR_REFRACTIVITY"][band]
    nr = lambda h: (6371 + h) * (1 + n0 * density(h)[0])
    impact = nr(height) * cos(radians(angle))
    low = brentq(lambda z: nr(z) - impact, 0, height) if angle < 0 else height

    def kernel(x):
        h = low + x*x
        d, slope = density(h)
        n = 1 + n0*d
        # Factor the radicand to keep precision near tangency.
        delta = x*x*n + (6371 + low)*n0*(d - density(low)[0]) + nr(low) - impact
        return -2*x*impact*n0*slope / (n*sqrt(delta*(nr(h) + impact)))

    def leg(top):
        return quad(kernel, 0, sqrt(top-low), epsabs=2e-10,
                    points=[sqrt(z-low) for z in interfaces if low < z < top])[0]
    return (leg(120) + (leg(height) if angle < 0 else 0)) * 648000 / pi


def column(aod, n):
    # Top to bottom. The high-altitude tail above 86 km contributes < 1e-5 of the mass.
    grid = [86, 30, 25, 20, 15, 11, 8, 6, 4, 3, 2, 1, .5, 0]
    if n > 48:
        grid = sorted(grid + [(a+b)/2 for a, b in zip(grid[1:], grid[2:])], reverse=True)

    def integrate(f):
        return np.array([quad(f, b, a, points=[z for z in interfaces+[2, 12, 22] if b < z < a])[0]
                         for a, b in zip(grid, grid[1:])])[:, None]

    def shape(f):
        v = integrate(f)
        return v / v.sum()

    ray = integrate(lambda z: density(z)[0]) * data["STANDARD_NUMBER_DENSITY"] * 1000 * data["RAYLEIGH_CROSS_SECTION"]
    ozone = shape(lambda z: exp(-((z-22)/(7 if z < 22 else 9))**2)) * 320 * 2.687e20 * data["OZONE_CROSS_SECTION"]
    # Boundary layer, OPAC free troposphere (2-12 km, scale height 8 km, tau 0.013), stratospheric background.
    aerosol = (aod * shape(lambda z: exp(-z/1.2)) + .013 * shape(lambda z: exp(-z/8) if 2 <= z <= 12 else 0)
               + .006 * shape(lambda z: exp(-.5*((z-20)/4)**2)))
    aerosol = aerosol * (np.array(data["BAND_CENTRE_NM"])/550)**-1.3
    extinction = ray + aerosol + ozone
    scatter = ray + .93*aerosol
    # Legendre moments of the Cornette-Shanks phase function by Gauss-Legendre quadrature.
    u, w = np.polynomial.legendre.leggauss(160)
    g = .72
    phase = 1.5*(1-g*g)*(1+u*u)/((2+g*g)*(1+g*g-2*g*u)**1.5)
    haze = (phase*w/2) @ np.polynomial.legendre.legvander(u, n-1)
    molecular = np.zeros(n)
    molecular[[0, 2]] = [1, .1]
    mix = (ray/scatter)[:, :, None]
    moments = mix*molecular + (1-mix)*haze
    moments[:, :, 0] = 1
    return np.cumsum(extinction, axis=0), scatter/extinction, moments


def solve(hour, aod, az, n):
    sun = data["sun"][str(hour)]
    tau, omega, moments = column(aod, n)
    # Rectilinear 321 x 181 view at 48 degrees elevation, 42 degrees vertical FOV.
    pixels = [(x, y) for y in range(10, 171, 40) for x in range(10, 311, 50)]
    rays = []
    for x, y in pixels:
        a, e = np.radians([az, 48])
        scale = np.tan(np.radians(21))*2/181
        right, up = (x-160)*scale, (90-y)*scale
        forward = cos(e) - up*np.sin(e)
        d = [forward*np.sin(a)+right*cos(a), forward*cos(a)-right*np.sin(a), np.sin(e)+up*cos(e)]
        rays.append(d / np.linalg.norm(d))
    rays = np.array(rays)
    phi = (np.arctan2(rays[:, 0], rays[:, 1]) - np.arctan2(*sun[:2])) % (2*pi)
    bands = []
    for b, flux in enumerate(data["SOLAR_IRRADIANCE"]):
        mu, _, down, _, intensity = pydisort(
            tau[:, b], omega[:, b], n, moments[:, b, :], sun[2], flux/sun[3]**2, 0,
            NFourier=38 if n == 48 else 48, BDRF_Fourier_modes=[data["LANDSCAPE_ALBEDO"][b]])
        bottom = tau[-1, b]
        assert abs(down(bottom)[1] / (sun[2]*flux/sun[3]**2 * exp(-bottom/sun[2])) - 1) < 1e-8
        order = np.argsort(-mu[mu < 0])
        grid = -mu[mu < 0][order]
        samples = intensity(bottom, phi)[mu < 0][order]
        assert grid[0] < min(rays[:, 2]) and max(rays[:, 2]) < grid[-1]
        bands.append(CubicSpline(grid, samples)(rays[:, 2]).diagonal())
    return rays, np.array(bands).T


with threadpool_limits(limits=1):
    skies = []
    for hour, aod, az in [(12, .08, 0), (12, .08, 115), (8, .02, 210), (8, .2, 35)]:
        rays, coarse = solve(hour, aod, az, 48)
        _, fine = solve(hour, aod, az, 64)
        delta = abs(coarse/fine-1).max()
        print(hour, aod, az, "max convergence residual", delta, flush=True)
        assert np.all(fine > 0) and delta < .005
        skies.append(dict(hour=hour, aod=aod, az=az, convergence=round(float(delta), 7),
                          directions=rays.round(10).tolist(), spectra=fine.round(10).tolist()))

refraction = [[height, angle, band, round(bending(height, angle, band), 5)]
              for height in [0, .18, 2.635, 5]
              for angle in [-1, -.25, 0, .1, .5, 1, 2, 5, 10, 20, 45, 70, 85]
              if angle >= 0 or height >= 2 or (angle == -.25 and height > 0)
              for band in [0, 6, 15]]
Path("tests/fixtures/transfer.json").write_text(json.dumps(dict(skies=skies, refraction=refraction))+"\n", encoding="utf8", newline="\n")
