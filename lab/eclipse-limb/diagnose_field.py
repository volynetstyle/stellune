"""Diagnostics after F5's failure (FIELD.md). They decide nothing.

1. The same columns at M heights, but summed over rays laid densely between them by interpolation: is it the form or the sum?
2. limb.py's rays with and without the limit at the closest approach: what the defect does to its published numbers.

Written for field.py at db19e40.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/diagnose_field.py     (out/diagnose_field.json, under a minute)
"""
import json

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
import field as f  # noqa: E402

L = f.L
lum = f.st.SOLAR_IRRADIANCE * f.st.CIE_Y / (f.st.SOLAR_IRRADIANCE * f.st.CIE_Y).sum()
XS = np.array([0.0, 20.0, 100.0, 400.0, 1200.0, 2280.0, 4000.0, 4540.0, 4660.0])


def denser(ray, n):
    v, w = np.linspace(0, 1, ray["p"].shape[1]), np.linspace(0, 1, n)
    return {k: np.array([np.interp(w, v, row) for row in a]) for k, a in ray.items()}


def ratio(a, b):
    return np.abs(a / b - 1).max(0).round(5).tolist()


def main():
    D, au = 369000.0, 1.0
    out = {"x_km": XS.tolist()}
    h = np.arange(0.0, 100.001, 0.05)
    base = f.sky_rays(0.05, 1)
    full = {n: f.direct(denser(base, n), D, au, XS, 24)[0] for n in (8001, 32001)}
    out["reference, 0.0125 against 0.003 km"] = ratio(full[8001], full[32001])
    for m in (64, 128, 192):
        few = f.few_rays(m)
        for n in (m, 2001, 8001):
            got = f.direct(denser(few, n) if n != m else few, D, au, XS, 24)[0]
            out[f"{m} heights summed over {n} rays"] = ratio(got, full[32001])
    # limb.py's own rays at its own distance, with this file's sum
    _, tau_s, r_eff = f.F.CASES[0]
    L.H0 = h
    old = L.rays(tau_s, f.F.aerosol(r_eff)[0])
    a, b = (f.direct(denser(r, 8001), 384400.0, 1.0, XS, 24)[0] for r in (old, base))
    out["limb.py's defect: change of Y, mag (mended - old)"] = (-2.5 * np.log10(lum @ b / (lum @ a))).round(4).tolist()
    out["limb.py's defect: largest band, dex"] = np.abs(np.log10(b / a)).max(0).round(4).tolist()
    out["mended, mag Y (direct)"] = (-2.5 * np.log10(lum @ b)).round(3).tolist()
    (L.OUT / "diagnose_field.json").write_text(json.dumps(out, indent=1), newline="\n")
    for k, v in out.items():
        print(k, v)


if __name__ == "__main__":
    main()
