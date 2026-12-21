"""Witnesses for limb.py: where the rays land (caustics), convergence of the edge and the centre, energy.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/checks.py      (writes lab/eclipse-limb/out/checks.*)
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import limb as L  # noqa: E402

B = 7  # 542.5 nm, near V; the edge per band, the sweep is cheap
out = {}

# ---- 1. where the ray from the Sun's centre lands, by tangent height ------------------------------------------
r = L.rays()
q = r["p"] * (1 + L.D / L.AU) - L.D * r["delta"]  # signed: negative once the ray has crossed the axis
dq = np.gradient(q, L.H0, axis=1)
out["landing"] = {
    f"{L.BANDS[b]:.1f}": {
        "x_at_h_km": {f"{h}": float(q[b, int(h / 0.05)]) for h in (0, 2, 5, 10, 15, 20, 30, 50)},
        "dx_dh_min": float(dq[b].min()), "dx_dh_max": float(dq[b].max()),
        "dx_dh_zero_at_h": [float(L.H0[i]) for i in np.where(np.diff(np.sign(dq[b])) != 0)[0]],
        "h_where_x_is_2000": float(np.interp(-2000.0, q[b][::-1] if q[b][0] > q[b][-1] else q[b], L.H0[::-1] if q[b][0] > q[b][-1] else L.H0))
        if q[b].min() < -2000 else None,
    } for b in (1, 7, 14)
}

# ---- 2. convergence of the edge (band B) and the centre ----------------------------------------------------------
X_EDGE = np.arange(4450.0, 4850.0, 1.0)


def measure():
    rr = L.rays()
    above = L.direct(L.R + 100.0, L.R + 9000.0)
    geo_x = L.X
    E = above + L.irradiance(rr["p"][B], rr["delta"][B], np.exp(-rr["tau"][B]))
    g = np.gradient(np.log(np.maximum(E, 1e-15)), geo_x)
    win = (geo_x > 4450) & (geo_x < 4850)
    return float(geo_x[win][np.argmax(g[win])]), float(-2.5 * np.log10(E[0]))


base = dict(X=L.X.copy(), H0=L.H0.copy(), TT=L.TT.copy(), GL=(L.GL_X, L.GL_W), DP=L.DP)


def setting(xstep=1.0, h0step=0.05, tt=2500, gl=24, dp=0.5):
    L.X = np.concatenate([[0.0], X_EDGE[::int(xstep)] if xstep >= 1 else np.arange(4450.0, 4850.0, xstep)])
    L.H0 = np.arange(0.0, 100.0 + h0step / 2, h0step)
    L.TT = np.linspace(0.0, np.sqrt(125.0), tt)
    L.GL_X, L.GL_W = np.polynomial.legendre.leggauss(gl)
    L.DP = dp


rows = []
for name, kw in [("baseline, x 1 km", {}), ("x 0.25 km", {"xstep": 0.25}), ("h0 0.025", {"h0step": 0.025}),
                 ("ray t 5000", {"tt": 5000}), ("φ nodes 48", {"gl": 48}), ("direct dp 0.25", {"dp": 0.25})]:
    setting(**kw)
    edge, centre = measure()
    rows.append({"case": name, "edge_km": edge, "centre_mag": centre})
out["convergence"] = rows

# ---- 3. energy: the light the shadow removes, over the whole plane ---------------------------------------------
L.X = np.arange(0.0, 9001.0, 5.0)
L.H0, L.TT = base["H0"], base["TT"]
L.GL_X, L.GL_W = base["GL"]
L.DP = 0.5
m = 1 + L.D / L.AU
rr = L.rays()
T = np.exp(-rr["tau"][B])
p = rr["p"][B]
E_air = L.direct(L.R + 100.0, L.R + 12000.0) + L.irradiance(p, rr["delta"][B], T)
E_geo = L.direct(L.R, L.R + 12000.0)
area = lambda E: float(np.trapezoid((1.0 - E) * 2 * np.pi * L.X, L.X))
expected_geo = np.pi * (L.R * m) ** 2
expected_air = m**2 * (np.pi * p[0] ** 2 + float(np.trapezoid((1 - T) * 2 * np.pi * p, p)))
out["energy"] = {
    "solid_earth_deficit_over_expected": area(E_geo) / expected_geo,
    "air_deficit_over_expected": area(E_air) / expected_air,
    "note": "deficit = ∫(1 − E) 2πx dx over the plane at the Moon; expected = occulted + absorbed, scaled by (1 + D/AU)²",
}
(L.OUT / "checks.json").write_text(json.dumps(out, indent=2), newline="\n")
