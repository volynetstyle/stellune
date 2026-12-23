"""7.1, transport in twilight: one job of the comparison, written to a file; and the verdict over all of them.

usage: twilight.py walk <out.json> <Sun, degrees> <nm> <walks, millions> <km>
       twilight.py sasktran <out.json> <Sun> <nm> <km> <columns> <incoming> <outgoing> <stokes> <thickest layer, km>
       twilight.py judge <folder>
"""

import glob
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
    # sasktran2 is linear between the levels: the same line, cut into four steps
    fine = np.interp(np.arange(4 * z.size - 3) / 4, np.arange(z.size), z)
    line = lambda q: medium.shells(np.interp(fine, z, q))
    return walk.sky(transfer.RADIUS_M + fine, np.array([line(q) for q in sca]), line(ab), tables, 90 - sun, ZENITH[i], AZIMUTH[i], ALBEDO, walks, seed=seed)


def judge(folder):
    """Luminance within 2 % and u'v' within 0.0015, for every direction and Sun."""
    nm, sun, *xyz = np.loadtxt(os.path.join(os.path.dirname(__file__), "..", "bands.csv"), delimiter=",").T
    got = {}
    for f in glob.glob(os.path.join(folder, "**", "*.json"), recursive=True):
        with open(f) as h:
            q = json.load(h)
        got[q["kind"], q["sun"], q["nm"]] = q
    worst = [0.0, 0.0]
    for s in (-2, -4, -6, -8):
        seen = {}
        for kind in ("walk", "sasktran"):
            bands = [b for b in nm if (kind, s, b) in got]
            i = np.isin(nm, bands)
            l = np.array([got[kind, s, b]["radiance"] for b in bands]) * sun[i, None]
            c = np.array([w[i] @ l for w in xyz])
            d = c[0] + 15 * c[1] + 3 * c[2]
            seen[kind] = c[1], 4 * c[0] / d, 9 * c[1] / d
            if kind == "walk":
                noise = np.sqrt((xyz[1][i, None] ** 2 * (np.array([got[kind, s, b]["noise"] for b in bands]) * sun[i, None]) ** 2).sum(0)) / c[1]
        a, b = seen["walk"], seen["sasktran"]
        y, uv = 100 * (b[0] / a[0] - 1), np.hypot(a[1] - b[1], a[2] - b[2])
        worst = [max(worst[0], np.abs(y).max()), max(worst[1], uv.max())]
        print(f"Sun {s}, {len(bands)} bands")
        for name, q, f in (("zenith angle", ZENITH, "7.0f"), ("azimuth", AZIMUTH, "7.0f"), ("luminance, %", y, "+7.2f"), ("noise, %", 100 * noise, "7.2f"), ("u'v'", uv, "7.4f")):
            print(f"  {name:14}", *(f"{v:{f}}" for v in q))
    print(f"largest: {worst[0]:.2f} % of luminance, {worst[1]:.4f} in u'v'; gate 2 % and 0.0015:", "ok" if worst[0] < 2 and worst[1] < 0.0015 else "FAILS")


if __name__ == "__main__" and sys.argv[1] == "judge":
    judge(sys.argv[2])
elif __name__ == "__main__":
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
        km, columns, incoming, outgoing, stokes, thick = float(sys.argv[5]), *map(int, sys.argv[6:10]), float(sys.argv[10])
        z = medium.edges(km)
        sca, ab, greek, _ = medium.medium(nm, z)
        # the same lines between more levels; the points of the multiply scattered light stay where they were
        nodes = z.copy()
        nodes[[0, -1]] = z[1] * 0.02, z[-1] - 100
        fine = np.concatenate([np.linspace(a, b, max(1, round((b - a) / 1000 / thick)) + 1)[:-1] for a, b in zip(z, z[1:])] + [z[-1:]])
        sca, ab = np.array([np.interp(fine, z, q) for q in sca]), np.interp(fine, z, ab)
        keep = dict(num_sza=columns, num_successive_orders_incoming=incoming, num_successive_orders_outgoing=outgoing, successive_orders_reduced_horizon_quadrature=False, successive_orders_altitude_grid_m=nodes)
        got = transfer.sky(fine, *medium.mixed(sca, ab, greek), 90 - sun, ZENITH, AZIMUTH, ALBEDO, stokes=stokes, orders=True, exact=keep)
        said["radiance"] = got[0, :, 0].tolist()
    said["seconds"] = round(time.time() - t, 1)
    with open(out, "w") as f:
        json.dump(said, f)
    print(kind, sun, nm, *said["settings"], *(f"{v:.3e}" for v in said["radiance"]), f"{said['seconds']} s")
    if "noise" in said:
        print("  noise, %:", *(f"{100 * n / v:.2f}" for n, v in zip(said["noise"], said["radiance"])))
