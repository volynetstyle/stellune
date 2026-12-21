"""M3: the frozen predictions, from stage G's geometry only (PREREGISTRATION.md, its amendment before stage G).

Inputs: out/g/<volume>.{npz,json} (stage_g.py in CI, fetched with `gh run download`), the WAC Hapke parameter maps
(lab/moon-spatial-colour/fetch.sh), and the Hapke model frozen in lab/moon-spatial-colour/spatial.py.

For every block admissible on geometry, I/F = π r_H at its i, e and α:
- for each multiple-scattering form;
- pixelwise (all parameters of its cell);
- with B_S0 and h_S replaced by their disc means, one set per test and band, over the cells admissible on geometry;
- and Stellune's law (moon.ts: ROLO held below 1.55° by the disc Lommel–Seeliger curve, times μ0/(μ0 + μ)).

Writes:
- out/m3_blocks.npz, the per-block table (git-ignored; the hash of its arrays is committed);
- out/predictions.json, the per-cell values the tests use, the disc means and that hash (committed before stage C).

Stage C (later) imports this module and calls `table()` and `cell_values()` on the surviving blocks.

Run:  lab/.venv/Scripts/python -I lab/moon-opposition/predict.py
"""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
LAB = HERE.parent
sys.path.insert(0, str(LAB / "moon-spatial-colour"))
import spatial as sp  # noqa: E402  (the frozen Hapke model: backward lobe, K = 1, θ̄ = 23.657°)
st = sp.st

G, OUT = HERE / "out" / "g", HERE / "out"
BANDS = ("A", "B")
NM = {"A": 415.0, "B": 750.0}
WAC_BAND = {"A": 2, "B": 6}  # 415 nm; 750 nm holds 689 nm
W566 = 3
FORMS = sp.MULTIPLE_SCATTERING
MIN_BLOCKS, MIN_FRAMES, MIN_PIXELS, MAX_IE = 50, 2, 48, 15.0
BINS = {"low": (0.0, 1.0), "ref": (4.0, 6.0), "t1_low": (0.25, 0.75), "t1_high": (1.5, 2.0)}
CURVE = np.arange(0.0, 4.0 + 1e-9, 0.25)
ROLO_MIN, ROLO_MAX = 1.55, 97.0


# --- inputs ------------------------------------------------------------------------------------------------------
def load_stage_g():
    """All volumes' blocks, with a global frame index, and the frames' metadata."""
    frames, parts = [], []
    for meta_path in sorted(G.glob("CL_*.json")):
        meta = json.loads(meta_path.read_text())
        z = np.load(meta_path.with_suffix(".npz"))
        part = {k: z[k] for k in z.files}
        part["frame"] = part["frame"].astype(np.int64) + len(frames)
        frames += meta["frames"]
        parts.append(part)
    assert frames, f"no stage G outputs in {G}"
    blocks = {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}
    for f in frames:
        assert f["FILTER_NAME"] in BANDS and f["OFFSET_MODE_ID"] == "2", f
    return frames, blocks


def table(frames, blocks):
    """The admissible blocks with cell, band and frame attributes (float64 geometry)."""
    filt = np.array([BANDS.index(f["FILTER_NAME"]) for f in frames])
    sub_solar = np.array([float(f["SUB_SOLAR_LONGITUDE"]) for f in frames])
    keep = ((blocks["n"] >= MIN_PIXELS) & (blocks["inc"] < MAX_IE) & (blocks["emi"] < MAX_IE)
            & (blocks["phase"] < BINS["ref"][1]))
    t = {k: v[keep] for k, v in blocks.items()}
    for k in ("lat", "lon", "inc", "emi", "phase"):
        t[k] = t[k].astype(np.float64)
    t["band"] = filt[t["frame"]]
    t["sub_solar"] = sub_solar[t["frame"]]
    lat_i, lon_i = np.floor(t["lat"]).astype(int), np.floor(t["lon"]).astype(int) % 360
    t["row"], t["col"] = 69 - lat_i, lon_i  # the maps' pixels on half-integer centres (lab/moon-spatial-colour)
    assert np.all((t["row"] >= 0) & (t["row"] < 140))
    t["cell"] = t["row"] * 360 + t["col"]
    return t


# --- predictions -------------------------------------------------------------------------------------------------
def ls_disc(g_deg):
    """moon.ts lommelSeeligerPhase: the disc-integrated Lommel–Seeliger phase curve, 1 at opposition."""
    g = np.radians(np.asarray(g_deg, float))
    c, s2 = np.cos(g / 2), np.sin(g / 2) ** 2
    with np.errstate(divide="ignore", invalid="ignore"):
        v = 1 - (s2 / c) * np.log(1 / np.tan(g / 4))
    return np.where(g <= 0, 1.0, v)


def stellune(t, band):
    """moon.ts lunarReflectance for one band (ROLO 311g, linear between filters, held below 1.55° by the disc
    Lommel–Seeliger curve; Φ the sub-solar longitude clamped to ±97°, libration 0), times μ0/(μ0 + μ)."""
    gd = np.clip(t["phase"], ROLO_MIN, ROLO_MAX)
    g = np.radians(gd)
    phi = np.radians(np.clip((t["sub_solar"] + 180) % 360 - 180, -ROLO_MAX, ROLO_MAX))
    p1, p2, p3 = np.exp(-gd / 4.06054), np.exp(-gd / 12.8802), np.cos((gd + 30.5858) / 16.7498)
    lam, a0, a1, a2, a3, b1, b2, b3, d1, d2, d3 = (c[:, None] for c in st.ROLO.T)
    ln = (a0 + g * (a1 + g * (a2 + g * a3)) + phi * (b1 + phi * phi * (b2 + phi * phi * b3))
          + d1 * p1 + d2 * p2 + d3 * p3)
    a = np.exp(ln)  # (filters, blocks)
    k = np.searchsorted(lam[:, 0], NM[band]) - 1
    f = (NM[band] - lam[k, 0]) / (lam[k + 1, 0] - lam[k, 0])
    disc = st.SI_SCALE * ((1 - f) * a[k] + f * a[k + 1])
    hold = ls_disc(t["phase"]) / ls_disc(ROLO_MIN)
    hold = np.where(t["phase"] < ROLO_MIN, hold, 1.0)
    mu0, mu = np.cos(np.radians(t["inc"])), np.cos(np.radians(t["emi"]))
    return disc * hold * mu0 / (mu0 + mu)


def hapke_iof(t, params, sel, form, override=None, chunk=50_000):
    out = np.empty(sel.sum())
    idx = np.flatnonzero(sel)
    for s in range(0, idx.size, chunk):
        j = idx[s:s + chunk]
        p = {n: params[n][j] for n in params}
        if override:
            p.update({n: np.full(j.size, v) for n, v in override.items()})
        mu0, mu, cos_g = sp.fixed_geometry(t["inc"][j], t["emi"][j], t["phase"][j])
        out[s:s + chunk] = np.pi * sp.hapke(p, mu0, mu, cos_g, "back", form)
    return out


def block_params(t, maps):
    """Each block's parameters: its cell's map pixel in its band's WAC band, no interpolation."""
    wac = np.array([WAC_BAND[b] for b in BANDS])[t["band"]]
    p = {n: maps[n][wac, t["row"], t["col"]] for n in ("w", "b", "c", "bs0", "hs")}
    for n, v in p.items():
        assert np.all(np.isfinite(v)), n
    return p


# --- bins, counts, cells -----------------------------------------------------------------------------------------
def in_bin(t, name):
    lo, hi = BINS[name] if isinstance(name, str) else name
    return (t["phase"] >= lo) & (t["phase"] < hi)


def qualified(t, band, rng):
    """Cells with at least 50 blocks from at least 2 frames in this band and phase range."""
    s = (t["band"] == BANDS.index(band)) & in_bin(t, rng)
    cells, counts = np.unique(t["cell"][s], return_counts=True)
    pairs = np.unique(np.stack([t["cell"][s], t["frame"][s]]), axis=1)
    fc, nf = np.unique(pairs[0], return_counts=True)
    frames = dict(zip(fc, nf))
    return {c for c, n in zip(cells, counts) if n >= MIN_BLOCKS and frames[c] >= MIN_FRAMES}


def cells_test1(t, band):
    return sorted(qualified(t, band, "t1_low") & qualified(t, band, "t1_high"))


def cells_test2(t):
    sets = [qualified(t, b, k) for b in BANDS for k in ("low", "ref")]
    return sorted(set.intersection(*sets))


def disc_means(maps, cells, band):
    rows, cols = np.divmod(np.array(cells, int), 360)
    w = WAC_BAND[band]
    return {n: float(np.mean(maps[n][w, rows, cols])) for n in ("bs0", "hs")}


# --- the table of predictions ------------------------------------------------------------------------------------
def predictions(t, maps, frozen=None):
    """Per-block I/F for every prediction. `frozen` (stage C) supplies the disc means and cell sets; otherwise they
    are computed here from the geometry."""
    if frozen is None:
        cells = dict(test2=cells_test2(t), **{f"test1_{b}": cells_test1(t, b) for b in BANDS})
        means = {f"test2_{b}": disc_means(maps, cells["test2"], b) for b in BANDS} if cells["test2"] else {}
        means |= {f"test1_{b}": disc_means(maps, cells[f"test1_{b}"], b) for b in BANDS if cells[f"test1_{b}"]}
        frozen = dict(cells=cells, disc_means=means)
    params = block_params(t, maps)
    pred = {}
    for band in BANDS:
        sel = t["band"] == BANDS.index(band)
        for form in FORMS:
            pred.setdefault(f"pix_{form}", np.full(t["phase"].size, np.nan))[sel] = hapke_iof(t, params, sel, form)
            for test in ("test1", "test2"):
                key = f"{test}_{band}"
                if key in frozen["disc_means"]:
                    v = hapke_iof(t, params, sel, form, override=frozen["disc_means"][key])
                    pred.setdefault(f"disc_{test}_{form}", np.full(t["phase"].size, np.nan))[sel] = v
        pred.setdefault("stellune", np.full(t["phase"].size, np.nan))[sel] = stellune({k: v[sel] for k, v in t.items()},
                                                                                        band)
    return pred, frozen


def cell_median(t, values, band, cell_list, rng):
    """Median over each listed cell's blocks in this band and range (NaN where the cell has none)."""
    s = (t["band"] == BANDS.index(band)) & in_bin(t, rng)
    pos = {c: k for k, c in enumerate(cell_list)}
    out = np.full(len(cell_list), np.nan)
    order = np.argsort(t["cell"][s], kind="stable")
    cs, vs = t["cell"][s][order], values[s][order]
    starts = np.flatnonzero(np.r_[True, cs[1:] != cs[:-1]])
    for a, b in zip(starts, np.r_[starts[1:], cs.size]):
        if cs[a] in pos:
            out[pos[cs[a]]] = np.median(vs[a:b])
    return out


def cell_values(t, values, frozen):
    """What the tests take from one column of I/F (observed or predicted), per frozen cell."""
    res = {}
    for band in BANDS:
        cl = frozen["cells"][f"test1_{band}"]
        s = np.log(cell_median(t, values, band, cl, "t1_low") / cell_median(t, values, band, cl, "t1_high"))
        curve = []
        for lo in CURVE[:-1]:
            rng = (lo, lo + 0.25)
            q = sorted(qualified(t, band, rng) & qualified(t, band, "ref"))
            r = np.log(cell_median(t, values, band, q, rng) / cell_median(t, values, band, q, "ref")) if q else []
            curve.append(dict(alpha=[lo, lo + 0.25], cells=len(q), median=float(np.median(r)) if q else None))
        res[f"test1_{band}"] = dict(S=s.tolist(), median=float(np.median(s)) if s.size else None, curve=curve)
    cl = frozen["cells"]["test2"]
    gain = {b: cell_median(t, values, b, cl, "low") / cell_median(t, values, b, cl, "ref") for b in BANDS}
    res["test2"] = dict(C=np.log(gain["A"] / gain["B"]).tolist())
    return res


def digest(arrays):
    h = hashlib.sha256()
    for k in sorted(arrays):
        a = np.ascontiguousarray(arrays[k])
        h.update(k.encode() + str(a.dtype.str).encode() + str(a.shape).encode() + a.tobytes())
    return h.hexdigest()


def main():
    frames, blocks = load_stage_g()
    t = table(frames, blocks)
    maps = sp.load_params()
    pred, frozen = predictions(t, maps)
    cols = {k: t[k] for k in ("frame", "row", "col", "n", "lat", "lon", "inc", "emi", "phase", "band", "cell")}
    cols |= {f"pred_{k}": v for k, v in pred.items()}
    np.savez_compressed(OUT / "m3_blocks.npz", **cols)
    rows, ccols = np.divmod(np.array(frozen["cells"]["test2"], int), 360)
    w566 = maps["w"][W566, rows, ccols]
    values = {k: cell_values(t, v, frozen) for k, v in pred.items()}
    result = dict(
        sha256_blocks=digest(cols), blocks=int(t["phase"].size), frames=len(frames),
        blocks_per_band={b: int((t["band"] == k).sum()) for k, b in enumerate(BANDS)},
        cells={k: v for k, v in frozen["cells"].items()}, disc_means=frozen["disc_means"],
        test2_w566=w566.tolist(), test2_w566_median=float(np.median(w566)) if w566.size else None,
        predictions=values,
    )
    (OUT / "predictions.json").write_text(json.dumps(result, indent=1, default=int))
    print(f"{len(frames)} frames, {result['blocks']} admissible blocks; cells: test 2 {len(frozen['cells']['test2'])}, "
          + ", ".join(f"test 1 {b} {len(frozen['cells'][f'test1_{b}'])}" for b in BANDS))
    for k, v in values.items():
        print(f"  {k:28s} S_A {v['test1_A']['median']}  S_B {v['test1_B']['median']}  "
              f"C mean {np.mean(v['test2']['C']) if v['test2']['C'] else None}")
    print("sha256", result["sha256_blocks"])


if __name__ == "__main__":
    main()
