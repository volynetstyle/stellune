"""7.1, transport in twilight: one job of the comparison, written to a file.

usage: twilight.py walk <out.json> <Sun, degrees> <nm> <walks, millions> <km>
       twilight.py sasktran <out.json> <Sun> <nm> <km> <columns> <incoming> <outgoing> <stokes>
"""

import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import medium
import numpy as np
import transfer
import walk

ZENITH = np.array([85, 85, 85, 80, 60, 60, 45, 0.01])
AZIMUTH = np.array([0, 60, 180, 20, 0, 90, 180, 0.0])
ALBEDO = 0.1


def part(job):
    sun, nm, km, i, walks, seed = job
    z = medium.edges(km)
    sca, ab, _, tables = medium.medium(nm, z)
    return walk.sky(transfer.RADIUS_M + z, medium.shells(sca), medium.shells(ab), tables, 90 - sun, ZENITH[i], AZIMUTH[i], ALBEDO, walks, seed=seed)


if __name__ == "__main__":
    kind, out, sun, nm = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
    t = time.time()
    said = {"kind": kind, "sun": sun, "nm": nm, "settings": sys.argv[5:]}
    if kind == "walk":
        walks, km, cut = int(float(sys.argv[5]) * 1e6), float(sys.argv[6]), 4
        part((sun, nm, km, 0, 10, 1))  # compiled once, before the others start
        jobs = [(sun, nm, km, i, walks // cut, 7919 * (k + 1)) for k in range(cut) for i in range(ZENITH.size)]
        with ProcessPoolExecutor(os.cpu_count()) as pool:
            got = np.array(list(pool.map(part, jobs))).reshape(cut, ZENITH.size, 2)
        said["radiance"] = got[..., 0].mean(0).tolist()
        said["noise"] = (np.sqrt((got[..., 1] ** 2).sum(0)) / cut).tolist()
    else:
        km, columns, incoming, outgoing, stokes = float(sys.argv[5]), *map(int, sys.argv[6:10])
        z = medium.edges(km)
        sca, ab, greek, _ = medium.medium(nm, z)
        keep = dict(num_sza=columns, num_successive_orders_incoming=incoming, num_successive_orders_outgoing=outgoing, successive_orders_reduced_horizon_quadrature=False)
        got = transfer.sky(z, *medium.mixed(sca, ab, greek), 90 - sun, ZENITH, AZIMUTH, ALBEDO, stokes=stokes, orders=True, exact=keep)
        said["radiance"] = got[0, :, 0].tolist()
    said["seconds"] = round(time.time() - t, 1)
    with open(out, "w") as f:
        json.dump(said, f)
    print(kind, sun, nm, *said["settings"], *(f"{v:.3e}" for v in said["radiance"]), f"{said['seconds']} s")
    if "noise" in said:
        print("  noise, %:", *(f"{100 * n / v:.2f}" for n, v in zip(said["noise"], said["radiance"])))
