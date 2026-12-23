"""7.1, spheres: against Wiscombe's published efficiencies, and the phase matrix against another code."""

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import miepython
import optics

# Wiscombe 1979, NCAR/TN-140+STR, table of test cases: m, x, Qsca, g.
TABLE = [
    (0.75, 0.099, 0.000007, 0.001448),
    (0.75, 0.101, 0.000008, 0.001507),
    (0.75, 10.0, 2.232265, 0.896473),
    (0.75, 1000.0, 1.997908, 0.844944),
    (1.33 - 1e-5j, 1.0, 0.093923, 0.184517),
    (1.33 - 1e-5j, 100.0, 2.096594, 0.868959),
    (1.5 - 1j, 0.055, 0.000011, 0.000491),
    (1.5 - 1j, 1.0, 0.6634538, 0.192136),
    (1.5 - 1j, 100.0, 1.283697, 0.850252),
    (1.5 - 1j, 10000.0, 1.236574, 0.846310),
]

fine = np.linspace(0, 180, 20001)
worst = 0
for m, x, qsca, g in TABLE:
    _, qe, qs, s1, s2 = optics.spheres(2 * np.pi, complex(m), np.array([x]), fine if x <= 100 else np.linspace(0, 180, 9))
    err = abs(qs[0] - qsca)
    rel = err / qsca
    ok = rel < 1e-3 or err < 1e-6  # the table prints six decimals
    line = f"m {m!s:14} x {x:<8} Qsca {qs[0]:.6f} table {qsca:.6f}"
    if 1 <= x <= 100:
        i = np.abs(s1[0]) ** 2 + np.abs(s2[0]) ** 2
        mu, s = np.cos(np.radians(fine)), np.sin(np.radians(fine))
        gg = np.trapezoid(i * mu * s, fine) / np.trapezoid(i * s, fine)
        ok &= abs(gg / g - 1) < 1e-3
        line += f"  g {gg:.6f} table {g:.6f}"
    print(("ok   " if ok else "FAIL ") + line)
    worst |= not ok

# A whole kind, at each angle, against miepython: independent code, the same sum over radii.
r = optics.radii(0.01, 12)[::4]
for name, m, median, width in (("fine", 1.45 - 0.01j, 0.15, 0.45), ("coarse", 1.52 - 0.003j, 2.2, 0.6)):
    v = optics.lognormal(r, median, width)
    ang = np.concatenate([np.linspace(0, 10, 21), np.linspace(12, 180, 57)])
    ext, sca, p = optics.ensemble(0.44, m, r, v.copy(), ang)
    w = v * np.log(r[1] / r[0])
    w[[0, -1]] *= 0.5
    k = 2 * np.pi / 0.44
    tot = np.zeros((3, len(ang)))
    csca = cext = 0
    for ri, wi in zip(r, w):
        s1, s2 = miepython.S1_S2(m, k * ri, np.cos(np.radians(ang)), norm="wiscombe")
        qe, qs, _, _ = miepython.efficiencies_mx(m, k * ri)
        n = wi / (4 / 3 * np.pi * ri**3)
        tot += n * np.array([(abs(s1) ** 2 + abs(s2) ** 2) / 2, (abs(s2) ** 2 - abs(s1) ** 2) / 2, (s2 * np.conj(s1)).real])
        csca += n * np.pi * ri**2 * qs
        cext += n * np.pi * ri**2 * qe
    ref = tot * 4 * np.pi / (k * k * csca)
    d = abs(p[0] / ref[0] - 1).max()
    q = abs(p[1:3] - ref[1:]).max(axis=1) / ref[0].min()
    e = max(abs(ext / cext - 1), abs(sca / csca - 1))
    full = np.linspace(0, 180, 20001)
    mean = np.trapezoid(optics.ensemble(0.44, m, r, v.copy(), full)[2][0] * np.sin(np.radians(full)), np.radians(full)) / 2
    print(f"     {name}: mean of P11 over the sphere {mean:.6f}")
    ok = abs(mean - 1) < 1e-3 and d < 1e-3 and e < 1e-3 and (abs(p[1:3] - ref[1:]) / ref[0]).max() < 1e-3
    worst |= not ok
    print(("ok   " if ok else "FAIL ") + f"{name}: P11 {d:.1e}, P12 P33 of P11 {(abs(p[1:3] - ref[1:]) / ref[0]).max():.1e}, extinction and scattering {e:.1e}")
sys.exit(int(worst))
