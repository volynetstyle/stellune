"""k_Moon below 1.55°: the frozen selection of KMOON.md (e17e933) on M3's blocks and stage C I/F.

Run:  lab/.venv/Scripts/python -I lab/moon-opposition/kmoon.py      (writes out/kmoon.json)
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import analyse as A  # noqa: E402
P = A.P

SEED, DRAWS, TOL = 1994, 2000, 0.02
H = {"A": 0.0629, "B": 0.0566}  # Sato's disc means over test 1's cells (predictions.json), fixed
H_GREY = 0.0598
LO = P.ROLO_MIN


def rolo_ratio(alpha, phi_deg, band):
    """A_ROLO(α)/A_ROLO(1.55°) at the band (linear between filters), ROLO's function continued below 1.55°."""
    lam, a0, a1, a2, a3, b1, b2, b3, d1, d2, d3 = (c[:, None] for c in P.st.ROLO.T)
    phi = np.radians(np.clip((phi_deg + 180) % 360 - 180, -P.ROLO_MAX, P.ROLO_MAX))

    def a(gd):
        g = np.radians(gd)
        ln = (a0 + g * (a1 + g * (a2 + g * a3)) + phi * (b1 + phi * phi * (b2 + phi * phi * b3))
              + d1 * np.exp(-gd / 4.06054) + d2 * np.exp(-gd / 12.8802) + d3 * np.cos((gd + 30.5858) / 16.7498))
        e = np.exp(ln)
        k = np.searchsorted(lam[:, 0], P.NM[band]) - 1
        f = (P.NM[band] - lam[k, 0]) / (lam[k + 1, 0] - lam[k, 0])
        return (1 - f) * e[k] + f * e[k + 1]
    return a(alpha) / a(np.full_like(alpha, LO))


def k0(t, band, phi):
    al = t["phase"]
    k = rolo_ratio(np.minimum(al, LO), phi, band) / (P.ls_disc(np.minimum(al, LO)) / P.ls_disc(LO))
    return np.where(al < LO, k, 1.0)


def b_shape(alpha, h):
    return 1 / (1 + np.tan(np.radians(alpha) / 2) / h)


def k1(alpha, B, h):
    k = (1 + B * b_shape(alpha, h)) / (1 + B * b_shape(LO, h))
    return np.where(alpha < LO, k, 1.0)


def cell_S(t, values, band, cells):
    return np.log(P.cell_median(t, values, band, cells, "t1_low") / P.cell_median(t, values, band, cells, "t1_high"))


def ci(rng, x):
    boot = np.median(x[rng.integers(0, x.size, (DRAWS, x.size))], axis=1)
    return [float(v) for v in np.percentile(boot, [2.5, 97.5])]


def passes(pred, obs, interval):
    return bool(abs(pred - obs) <= TOL and interval[0] <= pred <= interval[1])


def main():
    frozen, t, stats = A.load()
    frames, _ = P.load_stage_g()
    phi = np.array([float(f["SUB_SOLAR_LONGITUDE"]) for f in frames])[t["frame"]]
    rng = np.random.default_rng(SEED)
    cells = {b: A.surviving(t, frozen["cells"][f"test1_{b}"], [(b, "t1_low"), (b, "t1_high")], "cell")
             for b in P.BANDS}
    sel = {b: t["band"] == P.BANDS.index(b) for b in P.BANDS}
    obs = {b: cell_S(t, t["iof"], b, cells[b]) for b in P.BANDS}
    out = dict(cells={b: len(c) for b, c in cells.items()})

    # 1. grey or chromatic: paired S_750 - S_415 on cells in both bands
    both = sorted(set(cells["A"]) & set(cells["B"]))
    d = cell_S(t, t["iof"], "B", both) - cell_S(t, t["iof"], "A", both)
    interval = ci(rng, d)
    grey = interval[0] <= 0 <= interval[1]
    out["colour"] = dict(cells=len(both), median_diff=float(np.median(d)), ci95=interval, grey=bool(grey))

    # 2. K0 on all cells
    obs_ci = {b: ci(rng, obs[b]) for b in P.BANDS}
    res0 = {}
    for b in P.BANDS:
        pred = t["pred_stellune"] * np.where(sel[b], k0(t, b, phi), 1.0)
        m = float(np.median(cell_S(t, pred, b, cells[b])))
        res0[b] = dict(pred=m, obs=float(np.median(obs[b])), ci95=obs_ci[b],
                       passes=passes(m, float(np.median(obs[b])), obs_ci[b]))
    out["K0"] = dict(bands=res0, passes=all(v["passes"] for v in res0.values()),
                     k_at={str(a): {b: float(k0({"phase": np.array([a])}, b, np.array([0.0]))[0]) for b in P.BANDS}
                           for a in (0.25, 0.5, 1.0)})
    chosen = None
    if out["K0"]["passes"]:
        chosen = dict(candidate="K0")
    else:
        # 3. K1: fit on even cells, validate on odd ones
        par = {b: np.array([c % 360 % 2 for c in cells[b]]) for b in P.BANDS}
        even = {b: [c for c, p in zip(cells[b], par[b]) if p == 0] for b in P.BANDS}
        odd = {b: [c for c, p in zip(cells[b], par[b]) if p == 1] for b in P.BANDS}
        hs = {b: (H_GREY if grey else H[b]) for b in P.BANDS}

        def med_pred(B, b, cl):
            pred = t["pred_stellune"] * np.where(sel[b], k1(t["phase"], B, hs[b]), 1.0)
            return float(np.median(cell_S(t, pred, b, cl)))

        def fit(cl):
            o = {b: float(np.median(cell_S(t, t["iof"], b, cl[b]))) for b in P.BANDS}
            def solve(f):
                lo, hi = 0.0, 100.0
                if f(lo) >= 0:
                    return 0.0
                if f(hi) < 0:
                    return hi
                for _ in range(60):
                    mid = 0.5 * (lo + hi)
                    lo, hi = (mid, hi) if f(mid) < 0 else (lo, mid)
                return 0.5 * (lo + hi)
            if grey:
                Bg = solve(lambda B: np.mean([med_pred(B, b, cl[b]) - o[b] for b in P.BANDS]))
                return {b: Bg for b in P.BANDS}
            return {b: solve(lambda B, b=b: med_pred(B, b, cl[b]) - o[b]) for b in P.BANDS}

        B_even = fit(even)
        val = {}
        for b in P.BANDS:
            o_odd = cell_S(t, t["iof"], b, odd[b])
            iv = ci(rng, o_odd)
            m = med_pred(B_even[b], b, odd[b])
            val[b] = dict(pred=m, obs=float(np.median(o_odd)), ci95=iv, passes=passes(m, float(np.median(o_odd)), iv))
        ok = all(v["passes"] for v in val.values())
        out["K1"] = dict(h=hs, B_even=B_even, validation=val, passes=ok, cells_even={b: len(even[b]) for b in P.BANDS},
                         cells_odd={b: len(odd[b]) for b in P.BANDS})
        if ok:
            B_all = fit(cells)
            out["K1"]["B_all"] = B_all
            chosen = dict(candidate="K1", B=B_all, h=hs,
                          k_at={str(a): {b: float(k1(np.array([a]), B_all[b], hs[b])[0]) for b in P.BANDS}
                                for a in (0.25, 0.5, 1.0, 1.5)})
    out["chosen"] = chosen

    # recorded: the curve below 1.5° for the chosen candidate
    if chosen:
        curve = []
        for a in np.arange(0.0, 1.5, 0.25):
            r = (a, a + 0.25)
            row = dict(alpha=[float(a), float(a + 0.25)])
            for b in P.BANDS:
                q = sorted(P.qualified(t, b, r) & P.qualified(t, b, "ref"))
                if not q:
                    continue
                if chosen["candidate"] == "K0":
                    kk = k0(t, b, phi)
                else:
                    kk = k1(t["phase"], chosen["B"][b], chosen["h"][b])
                pred = t["pred_stellune"] * np.where(sel[b], kk, 1.0)
                f = lambda v: float(np.median(np.log(P.cell_median(t, v, b, q, r) / P.cell_median(t, v, b, q, "ref"))))  # noqa: E731
                row[b] = dict(cells=len(q), observed=f(t["iof"]), candidate=f(pred), stellune_now=f(t["pred_stellune"]))
            curve.append(row)
        out["curve"] = curve
    (HERE / "out" / "kmoon.json").write_text(json.dumps(out, indent=1))
    print(json.dumps({k: v for k, v in out.items() if k != "curve"}, indent=1))
    for row in out.get("curve", []):
        print(row)


if __name__ == "__main__":
    main()
