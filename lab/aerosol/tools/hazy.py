"""7.1, polarised light by day in air with particles, round Earth: sasktran2 against the random walks.

usage: hazy.py <Sun's height, degrees> <nm> <walks, millions> [streams] [columns]
"""

import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import medium
import numpy as np
import transfer
import walk

ALBEDO, KM = 0.1, 1
sun, nm, walks = float(sys.argv[1]), float(sys.argv[2]), int(float(sys.argv[3]) * 1e6)
streams = int(sys.argv[4]) if len(sys.argv) > 4 else 48
columns = int(sys.argv[5]) if len(sys.argv) > 5 else 1
AZ = np.array([4.5, 6, 8, 12, 20, 40, 70, 110, 150, 180.0])
ZENITH = np.concatenate([np.full(AZ.size, 90 - sun), [60, 30, 0.01, 40, 70]])
AZIMUTH = np.concatenate([AZ, [0, 0, 0, 180, 180]])


def part(job):
    i, n, seed = job
    z = medium.edges(KM)
    sca, ab, _, tables = medium.medium(nm, z)
    return walk.sky(transfer.RADIUS_M + z, medium.shells(sca), medium.shells(ab), tables, 90 - sun, ZENITH[i], AZIMUTH[i], ALBEDO, n, seed=seed)


if __name__ == "__main__":
    z = medium.edges(KM)
    sca, ab, greek, _ = medium.medium(nm, z)
    kw = dict(streams=streams, exact=dict(num_sza=columns))
    t = time.time()
    a = transfer.sky(z, *medium.mixed(sca, ab, greek), 90 - sun, ZENITH, AZIMUTH, ALBEDO, **kw)[0, :, 0]
    t1 = time.time()
    s = transfer.sky(z, *medium.mixed(sca, ab, greek), 90 - sun, ZENITH, AZIMUTH, ALBEDO, stokes=1, **kw)[0, :, 0]
    t2 = time.time()
    few = transfer.sky(z, *medium.mixed(sca, ab, greek), 90 - sun, ZENITH, AZIMUTH, ALBEDO, **{**kw, "streams": 16})[0, :, 0]
    few /= transfer.sky(z, *medium.mixed(sca, ab, greek), 90 - sun, ZENITH, AZIMUTH, ALBEDO, stokes=1, **{**kw, "streams": 16})[0, :, 0]
    part((0, 10, 1))
    with ProcessPoolExecutor(os.cpu_count()) as pool:
        got = np.array(list(pool.map(part, [(i, walks // 4, 7919 * (k + 1)) for k in range(4) for i in range(ZENITH.size)]))).reshape(4, -1, 2)
    m, noise = got[..., 0].mean(0), np.sqrt((got[..., 1] ** 2).sum(0)) / 4
    print(f"Sun {sun:g}, {nm:g} nm, {streams} streams, {columns} columns: {t1 - t:.1f} s polarised, {t2 - t1:.1f} s without")
    print("angle to the Sun | sasktran2 / walks - 1, % | noise, % | without polarisation, % | polarisation of 16 streams on the plain 48, %")
    for i, angle in enumerate(transfer.scattering_angle(90 - sun, ZENITH, AZIMUTH)):
        print(f"{angle:6.1f} {ZENITH[i]:5.0f} {AZIMUTH[i]:5.0f}  {100 * (a[i] / m[i] - 1):+7.2f} {100 * noise[i] / m[i]:6.2f} {100 * (s[i] / m[i] - 1):+8.2f} {100 * (s[i] * few[i] / a[i] - 1):+8.2f}")
    e = 100 * np.abs(a / m - 1)
    print(f"largest {e.max():.2f} %, gate 1 %:", "ok" if e.max() < 1 else "FAILS")
