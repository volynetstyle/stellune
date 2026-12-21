"""The first comparison with real eclipses, as PREREGISTRATION.md fixes it, without clouds.

Reads realsky.py's predictions (out/realsky/, from CI) and the observations read from the papers (observed/), and
writes out/compare.json. Nothing here is tuned: the residual, the reductions and the cases are the pre-registered
ones, and this file was committed before any prediction existed.

    r = log10(model) − log10(observed)

- 2011 Jun 15: each measured curve (503, 677, 867 nm W; 867 nm E) against the model at its window's middle, in the
  equatorial reading of the directions and in the ecliptic one; the window's ends as a sensitivity. log10 E is
  interpolated linearly in e to each measured distance, within the model's points on the disc. A measured distance
  the disc does not reach at that moment (the profiles were put together while the Moon moved) is not scored there,
  and is counted.
- 2008 Aug 16: the umbra (21:36) over the penumbra (22:11) at each disc point at e = 0.34°, normalised at 742.5 nm,
  at the compared band centres; the range over the points.
- 2019 Jan 21: Tycho's dimming in CIE Y, reported against 10.75 mag, not scored.
The direct and scattered parts are reported with every prediction.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/compare.py
"""
import csv
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import limb as L  # noqa: E402

HERE = Path(__file__).resolve().parent
PRED = HERE / "out" / "realsky"
OBS = HERE / "observed"
COMPARED_2008 = [417.5, 442.5, 467.5, 492.5, 517.5, 542.5, 592.5, 617.5, 667.5]
NORM_2008 = 742.5
TYCHO_MAG = 10.75


def load(label):
    return json.loads((PRED / (label.replace("-", "_").replace(" ", "_") + ".json")).read_text(encoding="utf-8"))


def summary(r):
    r = np.asarray(r, float)
    return {"n": int(r.size), "mean": float(r.mean()), "rms": float(np.sqrt((r * r).mean())),
            "min": float(r.min()), "max": float(r.max())}


# ---- 2011 -------------------------------------------------------------------------------------------------------------
def curves_2011():
    rows = list(csv.DictReader((OBS / "2011-06-15_fig2.csv").open(encoding="utf-8")))
    out = {}
    for name in ("503 W observed", "677 W observed", "867 W observed", "867 E observed"):
        pts = sorted((float(r["distance_deg"]), float(r["log10_relative_brightness"])) for r in rows if r["curve"] == name)
        out[name.replace(" observed", "")] = np.array(pts)
    return out


def model_curve(pred, frame, nm):
    """e and log10 E (total, direct, scattered) along one frame's direction, on the disc."""
    b = pred["nm"].index(nm)
    pts = [p for p in pred["points"] if p["name"].startswith(frame + " ")]
    e = np.array([p["e_deg"] for p in pts])
    d = np.array([p["direct"][b] for p in pts])
    s = np.array([p["scattered"][b] for p in pts])
    return e, d, s


def compare_2011():
    obs = curves_2011()
    res = {}
    for key, o in obs.items():
        nm, side = float(key.split()[0]), key.split()[1]
        res[key] = {}
        for frame in ("equatorial", "ecliptic"):
            res[key][frame] = {}
            for when in ("middle", "start", "end"):
                pred = load(f"2011-06-15 {side} {when}")
                e, d, s = model_curve(pred, frame, nm)
                inside = (o[:, 0] >= e.min()) & (o[:, 0] <= e.max())
                x, y = o[inside, 0], o[inside, 1]
                lt, ld, ls = (np.interp(x, e, np.log10(v)) for v in (d + s, d, s))
                r = lt - y
                res[key][frame][when] = {
                    "residual": summary(r),
                    "measured_e_range_used": [float(x.min()), float(x.max())],
                    "measured_points_outside_model": int((~inside).sum()),
                    "points": [{"e_deg": float(a), "observed": float(b), "model": float(c), "direct": float(p),
                                "scattered": float(q), "r": float(c - b)} for a, b, c, p, q in zip(x, y, lt, ld, ls)],
                }
    return res


# ---- 2008 -------------------------------------------------------------------------------------------------------------
def compare_2008():
    rows = list(csv.DictReader((OBS / "2008-08-16_spectrum.csv").open(encoding="utf-8")))
    spec = {float(r["wavelength_nm"]): float(r["relative_flux"]) for r in rows}
    obs = np.array([spec[nm] for nm in COMPARED_2008]) / spec[NORM_2008]
    um, pe = load("2008-08-16 umbra"), load("2008-08-16 penumbra")
    nm = np.array(um["nm"])
    idx = [int(np.argmin(np.abs(nm - c))) for c in COMPARED_2008]
    inorm = int(np.argmin(np.abs(nm - NORM_2008)))
    assert np.allclose(nm[idx], COMPARED_2008) and np.isclose(nm[inorm], NORM_2008)
    later = {p["name"]: p for p in pe["points"]}
    per_point = []
    for p in um["points"]:
        q = later.get(p["name"])
        if q is None:
            continue  # not facing the Earth at 22:11
        tot_u = np.add(p["direct"], p["scattered"])
        tot_p = np.add(q["direct"], q["scattered"])
        ratio = tot_u / tot_p
        shape = ratio[idx] / ratio[inorm]
        r = np.log10(shape) - np.log10(obs)
        per_point.append({
            "name": p["name"], "umbra_x_km": p["x_km"], "penumbra_x_km": q["x_km"],
            "residual": summary(r), "r_by_band": dict(zip(map(str, COMPARED_2008), r.tolist())),
            "model_shape": shape.tolist(),
            "scattered_share_umbra": dict(zip(map(str, COMPARED_2008 + [NORM_2008]),
                                              (np.array(p["scattered"]) / tot_u)[idx + [inorm]].tolist())),
            "umbra_direct": [p["direct"][i] for i in idx + [inorm]], "umbra_scattered": [p["scattered"][i] for i in idx + [inorm]],
            "penumbra_total": tot_p[idx + [inorm]].tolist(),
        })
    means = [x["residual"]["mean"] for x in per_point]
    rmss = [x["residual"]["rms"] for x in per_point]
    return {"observed_shape": dict(zip(map(str, COMPARED_2008), obs.tolist())), "points": per_point,
            "range_over_points": {"mean": [min(means), max(means)], "rms": [min(rmss), max(rmss)]}}


# ---- 2019 -------------------------------------------------------------------------------------------------------------
def report_2019():
    p = load("2019-01-21")["points"][0]
    d, s = np.array(p["direct"]), np.array(p["scattered"])
    yd, ys = float(L.luminous(d[:, None])[0]), float(L.luminous(s[:, None])[0])
    return {"tycho_e_deg": p["e_deg"], "x_km": p["x_km"], "delta_mag_Y": float(-2.5 * np.log10(yd + ys)),
            "delta_mag_Y_direct_only": float(-2.5 * np.log10(yd)), "scattered_share_Y": float(ys / (yd + ys)),
            "reported": TYCHO_MAG, "scored": False}


def main():
    pre = (HERE / "PREREGISTRATION.md").read_bytes()
    out = {"preregistration_sha256": hashlib.sha256(pre).hexdigest(),
           "predictions": sorted(p.name for p in PRED.glob("*.json")),
           "2011-06-15": compare_2011(), "2008-08-16": compare_2008(), "2019-01-21": report_2019()}
    (HERE / "out" / "compare.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")
    for key, v in out["2011-06-15"].items():
        for frame, w in v.items():
            m = w["middle"]["residual"]
            ends = [w[k]["residual"]["mean"] for k in ("start", "end")]
            print(f"2011 {key:6s} {frame:10s} mean r {m['mean']:+.3f}  rms {m['rms']:.3f}  (n {m['n']}, "
                  f"{w['middle']['measured_points_outside_model']} off the disc at the middle; "
                  f"window ends {ends[0]:+.3f} / {ends[1]:+.3f})")
    g = out["2008-08-16"]["range_over_points"]
    print(f"2008 shape: mean r {g['mean'][0]:+.3f}..{g['mean'][1]:+.3f}, rms {g['rms'][0]:.3f}..{g['rms'][1]:.3f} "
          f"over {len(out['2008-08-16']['points'])} points")
    t = out["2019-01-21"]
    print(f"2019 Tycho: {t['delta_mag_Y']:.2f} mag (direct only {t['delta_mag_Y_direct_only']:.2f}; reported {TYCHO_MAG})")


if __name__ == "__main__":
    main()
