"""7.1, transport by day without polarisation: sasktran2 against PythonicDISORT, the same homogeneous layers in both.

usage: day.py [streams]
"""

import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import optics
import transfer
from PythonicDISORT import pydisort
from threadpoolctl import threadpool_limits

COUNT = 1200
RINGS = (3.2, 6, 10, 30, 80, 120, 180)
AZIMUTH = np.array([4.5, 5, 6, 7, 9, 11, 14, 18, 24, 32, 45, 60, 80, 100, 130, 180.0])
RADIUS = 6.371e7  # ten Earths: the other code is flat, and at a thousand sasktran2 loses its digits
streams = int(sys.argv[1]) if len(sys.argv) > 1 else 40


def kind(wavelength, m, median, width):
    r = optics.radii(0.01, 20)[::2]
    ext, sca, p = optics.ensemble(wavelength, m, r, optics.lognormal(r, median, width))
    return sca / ext, transfer.moments(p[0], optics.ANGLES, COUNT)


KINDS = {"fine": kind(0.44, 1.45 - 0.01j, 0.15, 0.45), "coarse": kind(0.44, 1.52 - 0.003j, 2.2, 0.6)}


def disort(tau, ssa, leg, sza, view_zenith, azimuth, albedo, n):
    """tau, ssa [layers], top first; leg [layers, moments], weighted by 2l+1 like sasktran2's a1."""
    chi = leg / (2 * np.arange(leg.shape[1]) + 1)
    u = pydisort(np.cumsum(tau), ssa, chi, np.cos(np.radians(sza)), 1.0, 0.0, n, f_arr=np.maximum(chi[:, n], 0), NT_cor=True, BDRF=[albedo], interpolate_mu=True)[-1]
    return np.array([u(-np.cos(np.radians(v)), tau.sum(), np.radians(a)) for v, a in zip(view_zenith, azimuth)]).ravel()


if __name__ == "__main__":
    worst = 0
    # two homogeneous layers; sasktran2 is linear between levels and needs them fine
    z = np.concatenate([np.linspace(0, 2000, 41), np.linspace(2001, 20000, 37)])
    under = z <= 2000
    print("largest difference, %, by ring:", *(f"{a:g}-{b:g}" for a, b in zip(RINGS, RINGS[1:])))
    with threadpool_limits(1):
        for name, tau in (("fine", 0.6), ("coarse", 0.6), ("coarse", 0.05)):
            w, haze = KINDS[name]
            air = transfer.rayleigh(0.0279, COUNT)[:1]
            low = np.array([0.05, tau * w, tau * (1 - w)])
            high = 0.19
            share = low[:2].sum() / low.sum()
            both = (low[0] * air[0] + low[1] * haze[0]) / low[:2].sum()
            ext = np.where(under, low.sum() / 2000, high / 18000)[:, None]
            ssa = np.where(under, share, 1.0)[:, None]
            greek = np.zeros((4, COUNT, len(z), 1))
            greek[0, :, :, 0] = np.where(under, both[:, None], air[0][:, None])
            for sza in (50, 65, 75):
                views = [(sza, a) for a in AZIMUTH] + [(sza - d, 0) for d in (5, 8, 15, 30, 42, 45, 48)] + [(d, 180) for d in (5, 15, 40, 60, 75)]
                vz, az = np.array(views, float).T
                t0 = time.time()
                a = transfer.sky(z, ext, ssa, greek, sza, vz, az, 0.1, streams=streams, stokes=1, radius=RADIUS)[0, :, 0]
                t1 = time.time()
                b = disort(np.array([high, low.sum()]), np.array([1 - 1e-9, share]), np.array([air[0], both]), sza, vz, az, 0.1, streams)
                t2 = time.time()
                e = 100 * np.abs(a / b - 1)
                angle = transfer.scattering_angle(sza, vz, az)
                by = [e[(angle >= p) & (angle < q + 1e-6)] for p, q in zip(RINGS, RINGS[1:])]
                worst = max(worst, e.max())
                print(f"{name:7}{tau:5} Sun {sza}:", *(f"{q.max():7.3f}" if q.size else "      -" for q in by), f"  {t1 - t0:.2f} s, {t2 - t1:.2f} s")
    print(f"streams {streams}: largest {worst:.3f} %, gate 1 %:", "ok" if worst < 1 else "FAILS")
