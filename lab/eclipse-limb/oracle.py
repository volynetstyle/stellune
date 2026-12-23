"""Is field.py's reference converged to 0.2 %? (FIELD.md: before F6 is frozen.)

Everything the reference sums is made twice as fine at once, at one state, and compared, per band and place, with the light
that is there: the rays (0.05 to 0.025 km apart), the nodes along each (2500 to 5000), the samples between rays (4 and 64 to
8 and 256), the nodes over the Sun (24 to 48); for the scattered light the closest approaches (0.5 to 0.25 km), the nodes
(300 to 600), the azimuths (16 to 32), and places that field.py only interpolates.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/oracle.py     (out/oracle.json, about 1 min on 6 cores)
"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402

import field as f  # noqa: E402

D, AU = 369000.0, 1.0
XS = np.array([0.0, 5.0, 20.0, 40.0, 60.0, 80.0, 100.0, 200.0, 300.0, 600.0, 1000.0, 1400.0, 1800.0, 2000.0, 2100.0, 2200.0,
               2300.0, 2400.0, 2800.0, 3400.0, 4000.0, 4400.0, 4500.0, 4560.0, 4600.0, 4640.0, 4680.0, 4740.0, 4800.0, 5000.0,
               5600.0, 6200.0, 6800.0])


def direct(task):
    fine, part = task
    ray = f.sky_rays(0.025, 5000) if fine else f.sky_rays()
    return np.stack(f.direct(ray, D, AU, XS[part::6], *((48, 8, 256) if fine else (24, 4, 64))))


def scattered(fine):
    if not fine:
        return f.scattered(D)
    F = f.F
    F.D, F.NPHI = D, 32
    P = F.paths(np.arange(0.0, 80.01, 0.25), 600)
    _, tau_s, r_eff = F.CASES[0]
    keep = np.tensordot(np.array([F.SIGMA_R[-1], F.SIGMA_O3[-1], F.TILT[-1], 0.0]), P["out_cols"], 1) < 40.0
    source = F.make_source(F.sun_table(), [(tau_s, *F.aerosol(r_eff))])
    return F.scatter(P, X_SCAT, 32, source, keep).T


X_SCAT = np.array([0.0, 200.0, 1400.0, 3000.0, 4600.0])


def main():
    with ProcessPoolExecutor(6) as pool:
        f.make_rays(pool, 0.05, 2500)
        f.make_rays(pool, 0.025, 5000)
        slow = pool.submit(scattered, True)
        base = pool.submit(scattered, False)
        both = []
        for fine in (False, True):
            parts = list(pool.map(direct, [(fine, k) for k in range(6)]))
            a = np.empty((2, f.NB, len(XS)))
            for k, v in enumerate(parts):
                a[:, :, k::6] = v
            both.append(a)
        s, s_fine = base.result(), slow.result()
    scat = lambda x: np.exp([np.interp(x, f.X_S, np.log(v)) for v in s])
    total = both[1].sum(0) + scat(XS)
    eps = np.abs(both[0] - both[1]).sum(0) / total
    # the scattered light's own error, as a share of all light at those places
    low, high = (np.array([np.interp(X_SCAT, XS, v) for v in part]) for part in both[1])
    eps_s = np.abs(scat(X_SCAT) - s_fine) / (low + high + s_fine)
    res = {"D": D, "au": AU, "x_km": XS.tolist(), "direct_max_over_bands": eps.max(0).round(6).tolist(),
           "x_scattered_km": X_SCAT.tolist(), "scattered_max_over_bands": eps_s.max(0).round(6).tolist(),
           "max": float(eps.max()), "max_scattered": float(eps_s.max())}
    (f.L.OUT / "oracle.json").write_text(json.dumps(res, indent=1), newline="\n")
    for k, v in res.items():
        print(k, v)


if __name__ == "__main__":
    main()
