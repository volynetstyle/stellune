"""The ring's surge from the mean direction of its light (RING.md, compression). Writes out/ring_forms.json.
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/ring_forms.py
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from extended import GATE, k, theta_E  # noqa: E402
from ring import MOMENTS, NM, UMBRA, name  # noqa: E402

OBS = np.array([(0.0, 0.0)] + [(r * np.cos(a), r * np.sin(a)) for r in (0.25, 0.5, 0.75, 1)
                               for a in np.radians(np.arange(16) * 22.5)])
FINE = np.radians((np.arange(72 * 16) + 0.5) * 360 / (72 * 16))


def surge(tE, phi, o):
    """k toward the ring's azimuths phi, for observers o: (observer, azimuth)."""
    return k(tE * np.hypot(np.cos(phi)[None] - o[:, :1], np.sin(phi)[None] - o[:, 1:]))


def kappa(c):
    """The von Mises concentration with mean resultant length c, by bisection on the circle's own quadrature."""
    lo, hi = np.zeros_like(c), np.full_like(c, 5000.0)
    for _ in range(60):
        m = (lo + hi) / 2
        w = np.exp(m[..., None] * (np.cos(FINE) - 1))
        r = (w * np.cos(FINE)).sum(-1) / w.sum(-1)
        lo, hi = np.where(r < c, m, lo), np.where(r < c, hi, m)
    return (lo + hi) / 2


def main():
    errors, where, sub = {q: [] for q in ("production", "R1", "R2", "R3")}, [], 0.0
    for moment in MOMENTS:
        P = [np.load(HERE / "out" / "ring" / f"{name(moment)}_{h}.npz") for h in (0, 1)]
        x, psi, W = (np.concatenate([p[v] for p in P]) for v in ("x", "psi", "ring"))
        pa, D = np.radians(P[0]["pa"]), float(P[0]["D"])
        tE = theta_E(D)
        W = np.maximum(W, 0) / np.maximum(W, 0).sum(1, keepdims=True)
        u = np.radians(((np.arange(16) + 0.5) / 16 - 0.5) * 5)
        ks = np.mean([surge(tE, pa + d, OBS) for d in u], 0)
        oracle = np.einsum("psb,os->pob", W, ks)
        middle = np.einsum("psb,os->pob", W, surge(tE, pa, OBS))
        sub = max(sub, float(np.abs(np.log(middle / oracle)).max()))
        c = np.einsum("psb,sd->pbd", W, np.stack([np.cos(pa), np.sin(pa)], 1)) * np.sinc(2.5 / 180)
        n = np.linalg.norm(c, axis=2)
        dirs = c / n[..., None]
        sun = np.degrees(x / D)[:, None] * np.stack([np.cos(np.radians(psi)), np.sin(np.radians(psi))], 1)
        got = {"production": np.repeat(k(np.linalg.norm(sun[:, None] - tE * OBS[None], axis=2))[:, :, None], len(NM), 2)}
        dot = np.einsum("pbd,od->pob", c, OBS)
        got["R1"] = k(tE * np.sqrt(np.maximum(0, 1 + (OBS**2).sum(1)[None, :, None] - 2 * dot)))
        spot = k(tE * np.linalg.norm(dirs[:, None] - OBS[None, :, None], axis=3))
        even = surge(tE, FINE, OBS).mean(1)[None, :, None]
        got["R2"] = n[:, None] * spot + (1 - n[:, None]) * even
        kap = kappa(n)
        phi = np.arctan2(dirs[..., 1], dirs[..., 0])
        w = np.exp(kap[..., None] * (np.cos(FINE - phi[..., None]) - 1))
        got["R3"] = np.einsum("pbf,of->pob", w / w.sum(-1, keepdims=True), surge(tE, FINE, OBS))
        for q, v in got.items():
            errors[q].append(np.log(v / oracle).ravel())
        where += [dict(moment=moment, x=int(x[p]), psi=int(psi[p]), nm=NM[b], o=OBS[i].round(3).tolist(),
                       c=round(float(n[p, b]), 3))
                  for p in range(len(x)) for i in range(len(OBS)) for b in range(len(NM))]
    print(f"averaging inside a sector moves K by at most {sub:.4f}")
    X = np.array([w["x"] for w in where])
    B = np.array([w["nm"] for w in where])
    out = {"inside_a_sector": sub, "forms": {}}
    for q, e in errors.items():
        e = np.abs(np.concatenate(e))
        r = dict(max=float(e.max()), p50=float(np.median(e)), p95=float(np.percentile(e, 95)),
                 over_gate=float((e > GATE).mean()), worst=where[int(e.argmax())], passes=bool(e.max() <= GATE),
                 max_by_x={str(v): float(e[X == v].max()) for v in sorted(set(X.tolist()))},
                 max_by_band={f"{v:g}": float(e[B == v].max()) for v in NM},
                 umbra_max=float(e[X <= UMBRA].max()))
        out["forms"][q] = r
        print(f"{q:11s} max {r['max']:.4f} p50 {r['p50']:.4f} p95 {r['p95']:.4f} over 1 % {r['over_gate']:.3f} "
              f"passes {r['passes']}\n            worst {r['worst']}\n            by x "
              + " ".join(f"{a}:{v:.4f}" for a, v in r["max_by_x"].items())
              + "\n            by band " + " ".join(f"{a}:{v:.4f}" for a, v in r["max_by_band"].items()))
    out["chosen"] = next((q for q in ("R1", "R2", "R3") if out["forms"][q]["passes"]), None)
    print("chosen:", out["chosen"])
    (HERE / "out" / "ring_forms.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    main()
