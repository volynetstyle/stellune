"""2008 Aug 16 after the first comparison: the reference region, then the ozone ablation. A diagnosis, not a fit.

PREREGISTRATION.md (the amendments after the first comparison) fixes what this reports, before its inputs exist:

1. The shape with the reference as the papers describe it: the penumbra region near the North lunar pole at 22:11
   ("penumbra north"), next to the first comparison's same-point reference, which was still in the umbra.
2. The ozone ablation, on the corrected case. The model runs again with every sector's ozone times k = 0, 0.9 and
   1.1, at the umbra and at the reference. It reports:
   - the ozone imprint on the shape, log10 shape(k=1) − log10 shape(k=0);
   - its derivative g(λ) = ∂ log10 shape / ∂k at k = 1, from 0.9 and 1.1;
   - per disc point, the residual's projection on g: r ≈ a g (and r ≈ a g + c);
   - the share of the residual's sum of squares that this explains;
   - the scale 1 + a it implies.
   The implied scale says whether the residual has ozone's form. It is not adopted anywhere.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/diagnose_2008.py      (after the CI run; writes out/diagnose_2008.json)
"""
import csv
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import COMPARED_2008, NORM_2008, OBS, PRED  # noqa: E402

HERE = Path(__file__).resolve().parent
SCALES = (0.0, 0.9, 1.0, 1.1)


def load(name, k):
    suffix = "" if k == 1.0 else f"_o3x{k:g}"
    return json.loads((PRED / (name + suffix + ".json")).read_text(encoding="utf-8"))


def observed():
    rows = list(csv.DictReader((OBS / "2008-08-16_spectrum.csv").open(encoding="utf-8")))
    spec = {float(r["wavelength_nm"]): float(r["relative_flux"]) for r in rows}
    return np.array([spec[nm] for nm in COMPARED_2008]) / spec[NORM_2008]


def shapes(umbra, ref):
    """log10 shape per disc point (by name) at the compared bands, normalised at 742.5 nm."""
    nm = np.array(umbra["nm"])
    idx = [int(np.argmin(np.abs(nm - c))) for c in COMPARED_2008]
    inorm = int(np.argmin(np.abs(nm - NORM_2008)))
    later = {p["name"]: p for p in ref["points"]}
    out = {}
    for p in umbra["points"]:
        q = later.get(p["name"])
        if q is None:
            continue
        ratio = np.add(p["direct"], p["scattered"]) / np.add(q["direct"], q["scattered"])
        out[p["name"]] = np.log10(ratio[idx] / ratio[inorm])
    return out


def project(r, g):
    if np.abs(g).max() < 1e-4:  # no ozone form to project on: the shape barely depends on ozone
        return {"a": None, "implied_scale": None, "explained": None, "with_constant": None}
    a = float(r @ g / (g @ g))
    A = np.vstack([g, np.ones_like(g)]).T
    (a2, c2), *_ = np.linalg.lstsq(A, r, rcond=None)
    ss = float(r @ r)
    return {"a": a, "implied_scale": 1 + a, "explained": 1 - float(((r - a * g) ** 2).sum()) / ss,
            "with_constant": {"a": float(a2), "c": float(c2), "implied_scale": 1 + float(a2),
                              "explained": 1 - float(((r - a2 * g - c2) ** 2).sum()) / ss}}


def span(v):
    v = [x for x in v if x is not None]
    return [min(v), max(v)] if v else None


def main():
    obs = np.log10(observed())
    first = shapes(load("2008_08_16_umbra", 1.0), load("2008_08_16_penumbra", 1.0))
    by_k = {k: shapes(load("2008_08_16_umbra", k), load("2008_08_16_penumbra_north", k)) for k in SCALES}
    bands = list(map(str, COMPARED_2008))
    points = []
    for name, s1 in by_k[1.0].items():
        r = s1 - obs
        g = (by_k[1.1][name] - by_k[0.9][name]) / 0.2
        points.append({"name": name, "r_first_comparison": dict(zip(bands, (first[name] - obs).tolist())),
                       "r": dict(zip(bands, r.tolist())), "rms": float(np.sqrt((r * r).mean())), "mean": float(r.mean()),
                       "ozone_imprint": dict(zip(bands, (s1 - by_k[0.0][name]).tolist())),
                       "d_shape_dk": dict(zip(bands, g.tolist())), "projection": project(r, g)})
    med = lambda key: np.median([[p[key][b] for b in bands] for p in points], 0).round(3).tolist()
    out = {"bands_nm": COMPARED_2008, "points": points,
           "median_by_band": {k: dict(zip(bands, med(k))) for k in ("r_first_comparison", "r", "ozone_imprint", "d_shape_dk")},
           "range": {"mean": [min(p["mean"] for p in points), max(p["mean"] for p in points)],
                     "rms": [min(p["rms"] for p in points), max(p["rms"] for p in points)],
                     "explained": span([p["projection"]["explained"] for p in points]),
                     "implied_scale": span([p["projection"]["implied_scale"] for p in points])}}
    (HERE / "out" / "diagnose_2008.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")
    print("bands             ", "  ".join(f"{b:>6s}" for b in bands))
    for k in ("r_first_comparison", "r", "ozone_imprint", "d_shape_dk"):
        print(f"{k:18s}", "  ".join(f"{v:+6.3f}" for v in out["median_by_band"][k].values()))
    g = out["range"]
    print(f"corrected reference: mean r {g['mean'][0]:+.3f}..{g['mean'][1]:+.3f}, rms {g['rms'][0]:.3f}..{g['rms'][1]:.3f}")
    if g["explained"] is None:
        print("projection on ozone: not defined (the shape does not depend on ozone)")
    else:
        print(f"projection on ozone: explains {g['explained'][0]:.2f}..{g['explained'][1]:.2f}, "
              f"implied scale {g['implied_scale'][0]:.2f}..{g['implied_scale'][1]:.2f} (not adopted)")


if __name__ == "__main__":
    main()
