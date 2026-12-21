"""Is the kink near 2000 km the tropopause's fold smeared by the solar disc? Smooth T over 3 km and compare."""
import json, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import limb as L  # noqa: E402

B = 14  # 717.5 nm, the light of the umbra
L.X = np.arange(1500.0, 2800.0, 5.0)
res = {}
for smooth in (0.0, 3.0):
    L.TROPOPAUSE_SMOOTH_KM = smooth
    L.N_AIR, L.T_AIR = L.us76_number_density(L.H)
    r = L.rays()
    E = L.irradiance(r["p"][B], r["delta"][B], np.exp(-r["tau"][B]))
    curv = np.gradient(np.gradient(np.log(E), L.X), L.X)
    q = r["p"][B] * (1 + L.D / L.AU) - L.D * r["delta"][B]
    i = int(np.argmax(np.abs(curv[5:-5]))) + 5
    res[f"smooth {smooth} km"] = {"fold_dx_dh_sign_changes": int((np.diff(np.sign(np.gradient(q, L.H0))) != 0).sum()),
                                 "largest_curvature_at_km": float(L.X[i]), "largest_curvature": float(curv[i]),
                                 "fold_x_km": float(q[int(11.0 / 0.05)]), "fold_minus_sun": float(q[int(11.0 / 0.05)] - L.RS)}
(L.OUT / "kink.json").write_text(json.dumps(res, indent=2), newline="\n")
