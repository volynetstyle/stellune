"""2008 Aug 16: who lights the umbra at 0.34°, and from where on the limb? (step 2 of the plan after the first
comparison; no new physics.)

Reads realsky.py --parts for the 2008 umbra (out/realsky/2008_08_16_umbra_parts.json): the direct light per sector,
and the scattered light per sector and mechanism (Rayleigh, tropospheric aerosol, stratospheric aerosol). Reports, at
417.5, 442.5, 542.5 and 742.5 nm, the median over the 14 disc points:
- each mechanism's E / E_sun and its share of the total;
- the limb sectors that give half of each mechanism's light, with their latitude and longitude;
- the light that the observed shape asks for in the blue, given the model's 742.5 nm. The missing light, E_obs − E_model,
  is set against each mechanism's own light: how many times that mechanism would have to grow to supply it alone.
  That is a scale of the problem, not a fit.
- the residual's form against an additive grey light: the model's umbra/penumbra ratio plus a constant c (light with
  the reference region's spectrum), normalised at 742.5 nm. c is found per spot only to test the form, as the ozone
  projection in diagnose_2008.py; it is not adopted.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/diagnose_2008_scatter.py      (writes out/diagnose_2008_scatter.json)
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import PRED  # noqa: E402

HERE = Path(__file__).resolve().parent
SHOW = [417.5, 442.5, 542.5, 742.5]
MECH = ("direct", "rayleigh", "trop", "strat")


def grey_form():
    """Per spot: the c that best fits (ratio + c) / (ratio_742.5 + c) to the observed shape, in log10, on a grid."""
    from compare import COMPARED_2008, NORM_2008
    from diagnose_2008 import observed

    obs = np.log10(observed())
    u = json.loads((PRED / "2008_08_16_umbra.json").read_text(encoding="utf-8"))
    ref = {p["name"]: p for p in json.loads((PRED / "2008_08_16_penumbra_north.json").read_text(encoding="utf-8"))["points"]}
    nm = np.array(u["nm"])
    idx = [int(np.argmin(np.abs(nm - c))) for c in COMPARED_2008]
    i7 = int(np.argmin(np.abs(nm - NORM_2008)))
    cs = np.geomspace(1e-6, 1e-2, 4001)
    rows = []
    for p in u["points"]:
        q = ref[p["name"]]
        ratio = np.add(p["direct"], p["scattered"]) / np.add(q["direct"], q["scattered"])
        res = np.log10((ratio[idx][None, :] + cs[:, None]) / (ratio[i7] + cs[:, None])) - obs[None, :]
        k = int(np.argmin((res * res).sum(1)))
        r0 = np.log10(ratio[idx] / ratio[i7]) - obs
        rows.append({"name": p["name"], "c": float(cs[k]), "explained": 1 - float((res[k] ** 2).sum() / (r0 * r0).sum()),
                     "left": res[k].tolist(), "model_ratio_742": float(ratio[i7])})
    return {"points": rows, "c_range": [min(r["c"] for r in rows), max(r["c"] for r in rows)],
            "explained_range": [min(r["explained"] for r in rows), max(r["explained"] for r in rows)],
            "left_median": np.median([r["left"] for r in rows], 0).tolist()}


def main():
    pred = json.loads((PRED / "2008_08_16_umbra_parts.json").read_text(encoding="utf-8"))
    nominal = json.loads((PRED / "2008_08_16_umbra.json").read_text(encoding="utf-8"))
    diag = json.loads((HERE / "out" / "diagnose_2008.json").read_text(encoding="utf-8"))
    nm = np.array(pred["nm"])
    idx = [int(np.argmin(np.abs(nm - w))) for w in SHOW]
    sectors = pred["sectors"]
    # the parts against the committed totals (the same code path, run again)
    same = max(abs(a - b) / abs(b) for p, q in zip(pred["points"], nominal["points"])
               for a, b in zip(p["direct"] + p["scattered"], q["direct"] + q["scattered"]))
    by = {m: np.array([p["by_sector"][m] for p in pred["points"]]) for m in MECH}  # (point, sector, wavelength)
    total = sum(by[m].sum(1) for m in MECH)  # (point, wavelength)
    out = {"parts_vs_first_run_max_rel": same, "nm": SHOW, "mechanisms": {}, "sectors_for_half": {}}
    for m in MECH:
        e = by[m].sum(1)
        out["mechanisms"][m] = {"E_over_Esun": np.median(e[:, idx], 0).tolist(),
                                "share": np.median((e / total)[:, idx], 0).tolist()}
        half = {}
        for w, i in zip(SHOW, idx):
            per = np.median(by[m][:, :, i], 0)
            if per.sum() <= 0:
                continue
            order = np.argsort(per)[::-1]
            n = int(np.searchsorted(np.cumsum(per[order]) / per.sum(), 0.5)) + 1
            half[str(w)] = [{"pa_deg": sectors[s]["pa_deg"], "lat": round(sectors[s]["lat_deg"], 1),
                             "lon": round(sectors[s]["lon_deg"], 1), "share": float(per[s] / per.sum())} for s in order[:n]]
        out["sectors_for_half"][m] = half
    # the light the observed shape asks for, given the model's 742.5 nm
    r = diag["median_by_band"]["r"]  # log10 model/observed shape at the compared bands
    need = {}
    for w, i in zip(SHOW[:-1], idx[:-1]):
        key = str(w)
        if key not in r:
            continue
        model = float(np.median(total[:, i]))
        missing = model * (10 ** (-r[key]) - 1)
        need[key] = {"model": model, "missing": missing,
                     "times_own_light": {m: missing / float(np.median(by[m].sum(1)[:, i])) if np.median(by[m].sum(1)[:, i]) > 0
                                         else None for m in MECH}}
    out["missing_light"] = need
    out["grey_additive_form"] = grey_form()
    (HERE / "out" / "diagnose_2008_scatter.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")
    print(f"parts against the first run: max relative difference {same:.1e}")
    print("E/E_sun (share)  " + "".join(f"{w:>22.1f}" for w in SHOW))
    for m in MECH:
        v = out["mechanisms"][m]
        print(f"{m:16s}" + "".join(f"{e:12.2e} ({s:5.1%}) " for e, s in zip(v["E_over_Esun"], v["share"])))
    for w, v in need.items():
        t = ", ".join(f"{m} x{x:.3g}" for m, x in v["times_own_light"].items() if x is not None)
        print(f"{w} nm: missing {v['missing']:.2e} = {t}")
    for m in ("strat", "rayleigh"):
        for w in ("417.5", "742.5"):
            h = out["sectors_for_half"][m].get(w, [])
            print(f"{m} {w} nm: half from {len(h)} sectors: " +
                  ", ".join(f"PA {s['pa_deg']:.0f} ({s['lat']:+.0f},{s['lon']:+.0f})" for s in h[:6]))
    g = out["grey_additive_form"]
    print(f"additive grey light: c = {g['c_range'][0]:.2e}..{g['c_range'][1]:.2e} of the reference; explains "
          f"{g['explained_range'][0]:.3f}..{g['explained_range'][1]:.3f}; left (median) "
          + " ".join(f"{v:+.3f}" for v in g["left_median"]))
    h = out["sectors_for_half"]["direct"].get("742.5", [])
    print(f"direct 742.5 nm: half from {len(h)} sectors: " + ", ".join(f"PA {s['pa_deg']:.0f} ({s['lat']:+.0f},{s['lon']:+.0f})" for s in h[:6]))


if __name__ == "__main__":
    main()
