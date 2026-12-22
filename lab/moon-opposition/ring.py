"""The opposition surge on the eclipse's ring by limb sector (RING.md).
Run:  python -I lab/moon-opposition/ring.py compute "<moment>" <half 0|1>   (out/ring/; in CI)
      lab/.venv/Scripts/python -I lab/moon-opposition/ring.py analyse       (out/ring.json)
"""
import json
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
LIMB = HERE.parent / "eclipse-limb"
sys.path[:0] = [str(HERE), str(LIMB)]
from extended import GATE, k, theta_E  # noqa: E402

MOMENTS = ("2008-08-16 umbra", "2011-06-15 E middle", "2019-01-21")
X = (0, 800, 1600, 2400, 3200, 4000, 4600, 5000, 6000)
UMBRA = 4600
NM = (442.5, 542.5, 617.5, 692.5)
R = 6371.0
name = lambda m: m.replace("-", "_").replace(" ", "_")  # noqa: E731


def optics():
    """The renderer's own bands at NM: optics_for(NM) would average ozone over narrower ones."""
    import realsky as Q
    o = Q.optics_for(Q.L.BANDS)
    b = [int(np.argmin(np.abs(o["nm"] - n))) for n in NM]
    assert np.allclose(o["nm"][b], NM)
    return {q: v if q == "strat_550" else v[b] if v.ndim == 1 else v[:, b] for q, v in o.items()}


def by_sector(m, pts):
    """(ring, free): the light per point, sector and band, and the unbent sunlight above 100 km taken out of it."""
    import limb as L
    import realsky as Q
    m.direct(pts)
    m.scattered(pts)
    S = np.arcsin(L.SUN_RADIUS / m.sun_km)
    free = np.zeros((len(pts), Q.SECTORS))
    for s in range(Q.SECTORS):  # as Moment.direct
        p = np.arange(L.R + 100.0, L.R + 9000.0, L.DP) + m.radius[s] - L.R
        for i, (x, psi, D) in enumerate(pts):
            norm = np.pi * (S / (1 + D / m.sun_km)) ** 2 * (1 - L.U_LIMB / 3)
            free[i, s] = np.sum(p * L.DP * Q.sector_arc(p * (1 + D / m.sun_km), x, m.pa[s] - psi, D * S)) / (D * D * norm)
    return m.direct_by_sector + m.scattered_parts.sum(2) - free[:, :, None], free


def compute(moment, half):
    import realsky as Q
    t0 = time.time()
    m = Q.Moment(moment, optics(), Q.size_from_ratio())
    D = m.g["moon"]["distance_km"] - 1737.4
    grid = [(x, a) for x in X for a in (range(0, 360, 45) if x else [0])]
    grid = [q for i, q in enumerate(grid) if i % 2 == half]
    pts = [(float(x), np.radians(a), D) for x, a in grid]
    check = None
    if moment == MOMENTS[0] and half == 0:
        old = json.loads((LIMB / "out/realsky/2008_08_16_umbra_parts.json").read_text())
        b = [int(np.argmin(np.abs(np.array(old["nm"]) - n))) for n in NM]
        check = 0.0
        for q in (old["points"][0], old["points"][7]):
            ring, free = by_sector(m, [(q["x_km"], q["pa_rad"], q["D_km"])])
            want = sum(np.array(v) for v in q["by_sector"].values())[:, b]
            check = max(check, float((np.abs(ring[0] + free[0][:, None] - want) / want.sum(0)).max()))
        print("against the saved 2008 points:", check, flush=True)
        assert check < 1e-4
    ring, free = by_sector(m, pts)
    out = HERE / "out" / "ring"
    out.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(out / f"{name(moment)}_{half}.npz", x=[q[0] for q in grid], psi=[q[1] for q in grid], D=D,
                        pa=np.degrees(m.pa), nm=NM, ring=ring, free=free, check=np.nan if check is None else check)
    print(moment, half, f"{time.time() - t0:.0f} s")


def stats(e):
    e = np.abs(np.asarray(e)).ravel()
    return dict(max=float(e.max()), p50=float(np.median(e)), p95=float(np.percentile(e, 95)))


def analyse():
    obs = np.array([(0.0, 0.0)] + [(r * np.cos(a), r * np.sin(a)) for r in (0.5, 1) for a in np.radians(np.arange(0, 360, 45))])
    out = {}
    for moment in MOMENTS:
        parts = [np.load(HERE / "out" / "ring" / f"{name(moment)}_{h}.npz") for h in (0, 1)]
        x, psi, W, free = (np.concatenate([p[v] for p in parts]) for v in ("x", "psi", "ring", "free"))
        D, pa, psi = float(parts[0]["D"]), np.radians(parts[0]["pa"]), np.radians(psi)
        assert len(x) == 1 + 8 * (len(X) - 1) and (W > -1e-15).all()
        tE = theta_E(D)
        e = np.stack([np.cos(pa), np.sin(pa)], 1)
        ks = k(tE * np.linalg.norm(e[None] - obs[:, None], axis=2))  # (observer, sector)
        ln_sector = np.log(np.einsum("psb,os->pob", W, ks) / W.sum(1)[:, None])
        ln_uniform = np.log(ks.mean(1))[None, :, None]
        sun = np.degrees(x / D)[:, None] * np.stack([np.cos(psi), np.sin(psi)], 1)
        ln_prod = np.log(k(np.linalg.norm(sun[:, None] - tE * obs[None], axis=2)))[:, :, None]
        c = np.linalg.norm(np.einsum("psb,sd->pbd", W, e) / W.sum(1)[:, :, None], axis=2)
        cum = np.cumsum(-np.sort(-W, axis=1), 1) / W.sum(1)[:, None]
        half = (cum < 0.5).sum(1) + 1
        share = W.sum(1) / (W.sum(1) + free.sum(1)[:, None])
        rows = {}
        for zone, q in (("umbra", x <= UMBRA), ("penumbra", x > UMBRA)):
            rows[zone] = dict(
                bands={f"{n:g}": dict(vs_prod=stats((ln_sector - ln_prod)[q, :, b]),
                                      vs_uniform=stats((ln_sector - ln_uniform)[q, :, b])) for b, n in enumerate(NM)},
                vs_prod=stats((ln_sector - ln_prod)[q]), vs_uniform=stats((ln_sector - ln_uniform)[q]),
                uniform_vs_prod=stats((ln_uniform - ln_prod)[q]), band_spread=stats(np.ptp(ln_sector[q], axis=2)))
        rows["by_x"] = {str(v): dict(c=[float(c[x == v].min()), float(np.median(c[x == v])), float(c[x == v].max())],
                                     half=[int(half[x == v].min()), int(half[x == v].max())],
                                     ring_share=[float(share[x == v].min()), float(share[x == v].max())],
                                     vs_prod=stats((ln_sector - ln_prod)[x == v]),
                                     vs_uniform=stats((ln_sector - ln_uniform)[x == v]),
                                     band_spread=stats(np.ptp(ln_sector[x == v], axis=2))) for v in X}
        out[moment] = rows
        print(f"\n{moment}  D {D:.0f} km  (gate {GATE})")
        for zone in ("umbra", "penumbra"):
            for key in ("vs_prod", "uniform_vs_prod", "vs_uniform", "band_spread"):
                print(f"  {zone:9s}{key:16s}", {a: round(b, 4) for a, b in rows[zone][key].items()})
        for v, r in rows["by_x"].items():
            print(f"  x {v:>5s}  |c| {np.round(r['c'], 2)}  half {r['half']}  share {np.round(r['ring_share'], 4)}  "
                  f"vs_uniform {r['vs_uniform']['max']:.4f}  bands {r['band_spread']['max']:.4f}")
    (HERE / "out" / "ring.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    compute(sys.argv[2], int(sys.argv[3])) if sys.argv[1] == "compute" else analyse()
