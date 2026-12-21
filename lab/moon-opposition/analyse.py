"""M3: the frozen tests on stage C's I/F (PREREGISTRATION.md with its amendments, last before stage C).

Inputs:
- out/predictions.json (committed before stage C), out/m3_blocks.npz (predict.py; its hash is checked);
- out/g/*.json (stage G frames, committed), out/c/<volume>.{npz,json} (stage C, from CI).

A block survives if stage C kept at least 48 pixels (DN 0 or 255 and special I/F removed) and it is in the frozen table.
Every statistic, observed or predicted, is formed over the same surviving blocks; cells can only drop out.

Writes out/m3_result.json and prints the verdicts.
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/analyse.py
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import predict as P  # noqa: E402

OUT = HERE / "out"
C_DIR = OUT / "c"  # stage C outputs
SEED = 1994  # the bootstraps' seed, fixed here before stage C's data were read
CELL_DRAWS, FRAME_DRAWS = 2000, 500
STELLUNE_MARGIN = 0.02
FORMS = P.FORMS


def load():
    frozen = json.loads((OUT / "predictions.json").read_text())
    z = np.load(OUT / "m3_blocks.npz")
    t = {k: z[k] for k in z.files}
    assert P.digest(t) == frozen["sha256_blocks"], "the per-block table is not the frozen one"
    # The frozen table's row and col are the maps' pixel (predict.table); the block's position in its frame comes
    # from stage G's outputs through the same table(), and must match the frozen table block for block.
    frames, blocks = P.load_stage_g()
    blocks |= dict(block_row=blocks["row"].copy(), block_col=blocks["col"].copy())
    g = P.table(frames, blocks)
    for k in ("frame", "lat", "lon", "inc", "emi", "phase", "row", "col"):
        assert np.array_equal(g[k], t[k]), k
    t["block_row"], t["block_col"] = g["block_row"], g["block_col"]
    offsets, total = {}, 0
    for meta_path in sorted((OUT / "g").glob("CL_*.json")):
        offsets[meta_path.stem] = total
        total += len(json.loads(meta_path.read_text())["frames"])
    assert total == frozen["frames"]
    keys, iof, n, info = [], [], [], {}
    for vol, off in offsets.items():
        c = np.load(C_DIR / f"{vol}.npz")
        info[vol] = json.loads((C_DIR / f"{vol}.json").read_text())
        keys.append((c["frame"].astype(np.int64) + off) * 10000 + c["row"].astype(np.int64) * 100 + c["col"])
        iof.append(c["iof"])
        n.append(c["n"])
    keys, iof, n = np.concatenate(keys), np.concatenate(iof), np.concatenate(n)
    tkey = t["frame"].astype(np.int64) * 10000 + t["block_row"].astype(np.int64) * 100 + t["block_col"]
    assert np.unique(tkey).size == tkey.size
    order = np.argsort(keys)
    pos = np.searchsorted(keys[order], tkey)
    pos = np.minimum(pos, keys.size - 1)
    found = keys[order][pos] == tkey
    idx = order[pos]
    t["iof"] = np.where(found, iof[idx], np.nan)
    t["n_c"] = np.where(found, n[idx], 0)
    keep = found & (t["n_c"] >= P.MIN_PIXELS) & np.isfinite(t["iof"]) & (t["iof"] > 0)
    stats = dict(blocks_frozen=int(tkey.size), blocks_found=int(found.sum()), blocks_surviving=int(keep.sum()),
                 stage_c_failures={v: i["failures"] for v, i in info.items() if i["failures"]},
                 pixels_dn_0_or_255=sum(i["dn_0_or_255"] for i in info.values()))
    return frozen, {k: v[keep] for k, v in t.items()}, stats


def surviving(t, cells, band_ranges, key):
    """The frozen cells that still meet the minimums on the surviving blocks."""
    ok = set(cells)
    for band, rng in band_ranges:
        ok &= P.qualified(t, band, rng, key)
    return [c for c in cells if c in ok]


# --- test 1 ------------------------------------------------------------------------------------------------------
def test1(t, frozen, rng):
    out = {}
    columns = {"observed": t["iof"]} | {k[5:]: t[k] for k in t if k.startswith("pred_")}
    for band in P.BANDS:
        cells = surviving(t, frozen["cells"][f"test1_{band}"], [(band, "t1_low"), (band, "t1_high")], "cell")
        S = {k: np.log(P.cell_median(t, v, band, cells, "t1_low") / P.cell_median(t, v, band, cells, "t1_high"))
             for k, v in columns.items()}
        obs = S["observed"]
        boot = np.median(obs[rng.integers(0, obs.size, (CELL_DRAWS, obs.size))], axis=1)
        lo, hi = np.percentile(boot, [2.5, 97.5])
        med = {k: float(np.median(v)) for k, v in S.items()}
        stel = med["stellune"]
        lacks = (med["observed"] - stel > STELLUNE_MARGIN) and not (lo <= stel <= hi)
        curve = []
        for a in P.CURVE[:-1]:
            r = (a, a + 0.25)
            q = sorted(P.qualified(t, band, r) & P.qualified(t, band, "ref"))
            row = dict(alpha=[float(a), float(a + 0.25)], cells=len(q))
            if q:
                for k, v in columns.items():
                    row[k] = float(np.median(np.log(P.cell_median(t, v, band, q, r)
                                                    / P.cell_median(t, v, band, q, "ref"))))
            curve.append(row)
        out[band] = dict(cells=len(cells), medians=med, ci95=[float(lo), float(hi)],
                         stellune_lacks_surge=bool(lacks), missing=float(med["observed"] - stel), curve=curve)
    return out


# --- test 2 ------------------------------------------------------------------------------------------------------
def c_values(t, values, cells, key):
    gain = {b: P.cell_median(t, values, b, cells, "low", key) / P.cell_median(t, values, b, cells, "ref", key)
            for b in P.BANDS}
    return np.log(gain["A"] / gain["B"])


def frame_noise(t, cells, key, rng, ref=None):
    """N: the variance of C_x under resampling of frames within each cell (500 draws), averaged over cells.
    With `ref` (a column of predicted I/F), the variance is of C_obs - C_ref, both formed on the same resampled
    blocks, so that the resampling's change of phase mix within a bin cancels (see the amendment on N)."""
    var = []
    cell_of = t[key]
    for c in cells:
        parts = {}
        for b in P.BANDS:
            for bin_ in ("low", "ref"):
                s = (cell_of == c) & (t["band"] == P.BANDS.index(b)) & P.in_bin(t, bin_)
                fr, v = t["frame"][s], t["iof"][s]
                r = ref[s] if ref is not None else None
                parts[b, bin_] = [(v[fr == f], None if r is None else r[fr == f]) for f in np.unique(fr)]
        draws = np.empty(FRAME_DRAWS)
        for d in range(FRAME_DRAWS):
            lo, lr = {}, {}
            for k, groups in parts.items():
                pick = rng.integers(0, len(groups), len(groups))
                lo[k] = np.median(np.concatenate([groups[i][0] for i in pick]))
                if ref is not None:
                    lr[k] = np.median(np.concatenate([groups[i][1] for i in pick]))
            c_obs = np.log((lo["A", "low"] / lo["A", "ref"]) / (lo["B", "low"] / lo["B", "ref"]))
            c_ref = np.log((lr["A", "low"] / lr["A", "ref"]) / (lr["B", "low"] / lr["B", "ref"])) if lr else 0.0
            draws[d] = c_obs - c_ref
        var.append(np.var(draws))
    return float(np.mean(var))


def delta(obs, pix, disc, sel=None):
    sel = np.ones(obs.size, bool) if sel is None else sel
    r_pix, r_disc = np.mean((obs - pix)[sel] ** 2), np.mean((obs - disc)[sel] ** 2)
    return float(1 - r_pix / r_disc), float(r_pix), float(r_disc)


def test2(t, frozen, rng, maps):
    key = frozen["test2_cells_support"]
    cells = surviving(t, frozen["cells"]["test2"], [(b, k) for b in P.BANDS for k in ("low", "ref")], key)
    res = dict(support=key, cells_frozen=len(frozen["cells"]["test2"]), cells=len(cells))
    if len(cells) < 2:
        res["verdict"] = "not witnessed (too few cells)"
        return res
    obs = c_values(t, t["iof"], cells, key)
    centred = lambda c: P.centred(c, cells, key)  # noqa: E731
    o = centred(obs)
    N_old = frame_noise(t, cells, key, rng)  # the original estimator, reported only (amendment on N)
    rows, cols = P.pixels_of(cells, key)
    w566 = maps["w"][P.W566, rows, cols].mean(axis=1)
    darker = w566 < np.median(w566)
    res |= dict(N_original_estimator=N_old, sd_obs=float(np.std(o)), mean_C_obs=float(np.mean(obs)), forms={})
    verdicts = []
    for form in FORMS:
        pix_raw = c_values(t, t[f"pred_pix_{form}"], cells, key)
        disc_raw = c_values(t, t[f"pred_disc_test2_{form}"], cells, key)
        pix, disc = centred(pix_raw), centred(disc_raw)
        D = float(np.mean((pix - disc) ** 2))
        # N: the residual frame variance against the fixed midpoint of the two frozen models, on the same frames
        midpoint = 0.5 * (t[f"pred_pix_{form}"] + t[f"pred_disc_test2_{form}"])
        N = frame_noise(t, cells, key, rng, midpoint)
        d_all, r_pix, r_disc = delta(o, pix, disc)
        d_dark, _, _ = delta(o, pix, disc, darker)
        d_bright, _, _ = delta(o, pix, disc, ~darker)
        far = np.abs(pix_raw - disc_raw)
        trim = far < np.quantile(far, 0.9)
        d_trim, _, _ = delta(o, pix, disc, trim)
        slope = float(np.polyfit(pix, o, 1)[0])
        conditions = {
            "1 cells >= 30": len(cells) >= 30,
            "power N <= 3D": N <= 3 * D,
            "2 delta >= 0.25": d_all >= 0.25,
            "3 delta > 0 darker and brighter": d_dark > 0 and d_bright > 0,
            "4 delta >= 0.10 without the 10% largest |C_pix - C_disc|": d_trim >= 0.10,
            "5 R_disc - N > 0": r_disc - N > 0,
        }
        if not conditions["1 cells >= 30"] or not conditions["5 R_disc - N > 0"]:
            verdict = "not witnessed (too few cells / no signal above noise)"
        elif not conditions["power N <= 3D"]:
            verdict = "does not distinguish (frame noise above the predicted separation)"
        elif all(conditions.values()):
            verdict = "pixelwise witnessed"
        else:
            verdict = "pixelwise not supported"
        verdicts.append(verdict)
        res["forms"][form] = dict(
            N=N, D=D, R_pix=r_pix, R_disc=r_disc, delta=d_all, delta_darker=d_dark, delta_brighter=d_bright,
            delta_trimmed=d_trim, slope_obs_on_pix=slope, sd_pix=float(np.std(pix)), sd_disc=float(np.std(disc)),
            mean_C_pix=float(np.mean(pix_raw)), mean_C_disc=float(np.mean(disc_raw)),
            mean_C_stellune=float(np.mean(c_values(t, t["pred_stellune"], cells, key))),
            conditions=conditions, verdict=verdict)
    res["verdict"] = ("pixelwise witnessed" if all(v == "pixelwise witnessed" for v in verdicts)
                      else "disc means stand: " + "; ".join(sorted(set(verdicts))))
    return res


def main():
    frozen, t, stats = load()
    rng = np.random.default_rng(SEED)
    maps = P.sp.load_params()
    result = dict(stats=stats, test1=test1(t, frozen, rng), test2=test2(t, frozen, rng, maps))
    (OUT / "m3_result.json").write_text(json.dumps(result, indent=1, default=lambda x: x.item()))
    print(json.dumps(stats))
    for band, r in result["test1"].items():
        m = r["medians"]
        print(f"test 1 {band}: {r['cells']} cells, S observed {m['observed']:.4f} [{r['ci95'][0]:.4f}, "
              f"{r['ci95'][1]:.4f}], Hapke pix {m['pix_aniso2002']:.4f}, Stellune {m['stellune']:.4f}; "
              f"Stellune lacks the surge: {r['stellune_lacks_surge']} (by {r['missing']:.4f})")
    r2 = result["test2"]
    print(f"test 2: {r2['cells']} of {r2['cells_frozen']} cells, original-estimator N "
          f"{r2.get('N_original_estimator', float('nan')):.3e} (reported only)")
    for form, f in r2.get("forms", {}).items():
        print(f"  {form}: N {f['N']:.3e} D {f['D']:.3e} delta {f['delta']:.3f} (darker {f['delta_darker']:.3f}, brighter "
              f"{f['delta_brighter']:.3f}, trimmed {f['delta_trimmed']:.3f}), R_disc {f['R_disc']:.3e}, "
              f"slope {f['slope_obs_on_pix']:.2f} -> {f['verdict']}")
    print("verdict:", r2["verdict"])


if __name__ == "__main__":
    main()
