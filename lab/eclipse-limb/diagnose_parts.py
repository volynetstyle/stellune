"""The parts of the compact limb field, each against the oracle's own (FIELD.md, before F6 is frozen). The field itself is
not computed here: nothing below is an error of F6.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/diagnose_parts.py     (after oracle.py; field_reference.npz is from field.py at db19e40)
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402

import field as f  # noqa: E402

D = 381600.0
oracle = f.sky_rays()
h = np.linspace(0.0, 100.0, oracle["p"].shape[1])
out = {}


def against(name, p, delta, tau):
    """Where a ray lands on the Moon, km, and its transmission, for rays that carry any light (tau < 25)."""
    lit = oracle["tau"] < 25.0
    off = np.abs((p - oracle["p"]) - D * (delta - oracle["delta"]))
    dim = np.abs(np.expm1(oracle["tau"] - tau))
    out[name] = {k: {"max": float(v[lit].max()), "at_km": float(np.broadcast_to(h, lit.shape)[lit][v[lit].argmax()])}
                 for k, v in (("landing_km", off), ("transmission", dim))}


# 1. The bending in proportion to the refractivity, at every height of the oracle
p, delta, cols = f.columns(h, f.F.B550)
k = np.array([f.L.refractivity(nm) for nm in f.BANDS])
k0 = k[f.F.B550]
sigma = f.cross_sections()
against("one band's rays for all", (1 + k[:, None] * ((p / (f.R + h) - 1) / k0)) * (f.R + h), k[:, None] / k0 * delta, sigma.T @ cols)

# 2. Each band's own rays, from 192 heights and from 192 and the tropopause, read between them
for name, nodes in (("192 heights", 100 * np.linspace(0, 1, 192) ** 1.5),
                    ("192 heights and 11 km", np.union1d(100 * np.linspace(0, 1, 192) ** 1.5, [11.0]))):
    at = [np.array([np.interp(nodes, h, row) for row in oracle[q]]) for q in ("p", "delta", "tau")]
    linear = [np.array([np.interp(h, nodes, row) for row in a]) for a in at]
    logs = [np.exp([np.interp(h, nodes, row) for row in np.log(a)]) for a in at[1:]]
    against(name + ", linear", *linear)
    against(name + ", logarithms", linear[0], *logs)

# 3. The scattered light from 8 places at one distance, carried by the square of the distance
ref = np.load(f.L.OUT / "field_reference.npz")
few = np.linspace(0, len(f.X_S) - 1, 8).round().astype(int)
xs = np.arange(0.0, 7001.0, 100.0)
for d in f.TEST_D:
    ln = lambda key, sel: np.array([np.interp(xs, f.X_S[sel], v) for v in np.log(ref[key][:, sel])])
    e = np.abs(np.expm1(ln("scattered_381600.0_1.0_0", few) + 2 * np.log(381600.0 / d) - ln(f"scattered_{d}_1.0_0", slice(None))))
    e = e[:, xs <= 4000.0]
    b, i = np.unravel_index(e.argmax(), e.shape)
    out[f"scattered light at {d:.0f} km, to 4000 km"] = {"max": float(e.max()), "x_km": float(xs[i]), "band_nm": float(f.BANDS[b])}

(f.L.OUT / "diagnose_parts.json").write_text(json.dumps(out, indent=1), newline="\n")
for key, v in out.items():
    print(key, v)
