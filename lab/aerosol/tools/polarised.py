"""7.1, polarised light in air: sasktran2 and the random walks against the tables of Natraj & Hovenier (2012, ApJ 748, 28).

usage: polarised.py <folder with I_DN_TAU_1 ...> [walks]
"""

import sys
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import transfer
import walk

folder, walks = Path(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 200000
PHI = (0, 30, 60, 90, 120, 150, 180)
FAR = 10  # Earths


def published(tau):
    """{(albedo, mu0, mu): seven radiances for a solar irradiance of pi}"""
    out, albedo = {}, None
    for line in (folder / f"I_DN_TAU_{tau}").read_text().splitlines():
        if "albedo" in line:
            albedo = float(line.split("=")[1])
        f = line.split()
        if len(f) == 9 and f[0][0].isdigit():
            out[albedo, round(float(f[0]), 2), round(float(f[1]), 2)] = np.array(f[2:], float)
    return out


worst = {"sasktran2": 0, "walks": 0, "without polarisation": 0}
for tau in (1, 2):
    table = published(tau)
    for albedo in (0.0, 0.25):
        for mu0 in (0.2, 0.5, 0.8):
            mus = (0.2, 0.4, 0.6, 0.8, 0.94)
            truth = np.array([table[albedo, mu0, m] for m in mus]).ravel() / np.pi
            vz, az = (q.ravel() for q in np.meshgrid(np.degrees(np.arccos(mus)), PHI, indexing="ij"))
            sza = np.degrees(np.arccos(mu0))
            z = np.linspace(0, 20000, 41 * tau)
            ext = np.full((z.size, 1), tau / 20000)
            greek = np.repeat(transfer.rayleigh(0, 16)[:, :, None, None], z.size, 2)
            kw = dict(streams=16, radius=FAR * transfer.RADIUS_M)
            a = transfer.sky(z, ext, np.ones_like(ext), greek, sza, vz, az, albedo, **kw)[0, :, 0]
            s = transfer.sky(z, ext, np.ones_like(ext), greek, sza, vz, az, albedo, stokes=1, **kw)[0, :, 0]
            some = np.arange(0, truth.size, 6)
            m, sd = walk.sky(transfer.RADIUS_M * FAR + np.linspace(0, 20000, 21), np.full((1, 20), tau / 20000), np.zeros(20), [walk.rayleigh(0)], sza, vz[some], az[some], albedo, walks)
            e = [100 * (a / truth - 1), 100 * (m / truth[some] - 1), 100 * (s / truth - 1)]
            pull = (m / truth[some] - 1) / (sd / m)
            for k, q in zip(worst, e):
                worst[k] = max(worst[k], np.abs(q).max())
            print(f"depth {tau} albedo {albedo:4} mu0 {mu0}: sasktran2 {np.abs(e[0]).max():.3f} %, walks {np.abs(e[1]).max():.2f} % (their noise {100 * (sd / m).max():.2f} %, mean pull {pull.mean():+.2f}, spread {np.sqrt((pull**2).mean()):.2f}), without polarisation {np.abs(e[2]).max():.1f} %", flush=True)
print("largest, %:", {k: round(float(v), 3) for k, v in worst.items()}, "gate 1 %:", "ok" if worst["sasktran2"] < 1 else "FAILS")
