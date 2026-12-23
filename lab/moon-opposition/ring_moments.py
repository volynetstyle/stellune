"""The ring's surge from the first two circular moments of its light (RING.md, the second harmonic).
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/ring_moments.py [test]      (writes out/ring_moments.json)
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from extended import GATE, theta_E  # noqa: E402
from ring import MOMENTS, NM, name  # noqa: E402
from ring_forms import FINE, OBS, surge  # noqa: E402

T = np.stack([np.cos(FINE), np.sin(FINE), np.cos(2 * FINE), np.sin(2 * FINE)], 1)  # (azimuth, 4)
MET = 1e-7


def density(m):
    """The maximum-entropy weights on FINE with the moments m = (Re m1, Im m1, Re m2, Im m2): damped Newton on the
    convex dual ln Σ exp(λ·T) − λ·m. Returns the weights and the largest moment error."""
    lam = np.zeros(4)

    def dual(q):
        e = T @ q
        top = e.max()
        return top + np.log(np.exp(e - top).sum()) - q @ m

    for _ in range(500):
        e = T @ lam
        w = np.exp(e - e.max())
        w /= w.sum()
        g = w @ T - m
        if np.abs(g).max() < 1e-11:
            break
        H = (T * w[:, None]).T @ T - np.outer(w @ T, w @ T)
        step = np.linalg.solve(H + 1e-14 * np.eye(4), g)
        t, f0 = 1.0, dual(lam)
        while t > 1e-12 and not dual(lam - t * step) <= f0 - 1e-4 * t * (g @ step):
            t /= 2
        if t <= 1e-12:
            break
        lam = lam - t * step
    e = T @ lam
    w = np.exp(e - e.max())
    w /= w.sum()
    return w, float(np.abs(w @ T - m).max())


def test():
    rng = np.random.default_rng(1)
    worst = back = 0.0
    for _ in range(300):
        # Sums of a few spots of any width: not of the form itself.
        w = sum(rng.random() * np.exp(10 ** rng.uniform(-1, 3) * (np.cos(FINE - rng.uniform(0, 2 * np.pi)) - 1))
                for _ in range(rng.integers(1, 4)))
        worst = max(worst, density(w / w.sum() @ T)[1])
        # Of the form: the distribution itself must come back.
        lam = rng.normal(size=4) * [3, 3, 1, 1]
        w = np.exp(T @ lam)
        w /= w.sum()
        back = max(back, np.abs(density(w @ T)[0] / w - 1).max())
    print(f"synthetic: moments met to {worst:.1e}, a known distribution returned to {back:.1e}")
    assert worst < MET and back < 1e-5


def main():
    test()
    if sys.argv[1:] == ["test"]:
        return
    errors, where, met = [], [], 0.0
    for moment in MOMENTS:
        P = [np.load(HERE / "out" / "ring" / f"{name(moment)}_{h}.npz") for h in (0, 1)]
        x, psi, W = (np.concatenate([p[v] for p in P]) for v in ("x", "psi", "ring"))
        pa, tE = np.radians(P[0]["pa"]), theta_E(float(P[0]["D"]))
        W = np.maximum(W, 0) / np.maximum(W, 0).sum(1, keepdims=True)
        u = np.radians(((np.arange(16) + 0.5) / 16 - 0.5) * 5)
        oracle = np.einsum("psb,os->pob", W, np.mean([surge(tE, pa + d, OBS) for d in u], 0))
        h = np.sinc(np.array([2.5, 2.5, 5, 5]) / 180)  # the light even within a sector
        m = np.einsum("psb,sq->pbq", W, np.stack([np.cos(pa), np.sin(pa), np.cos(2 * pa), np.sin(2 * pa)], 1)) * h
        fine = surge(tE, FINE, OBS)
        for p in range(len(x)):
            for b in range(len(NM)):
                w, off = density(m[p, b])
                met = max(met, off)
                errors.append(np.log(fine @ w / oracle[p, :, b]))
                where += [dict(moment=moment, x=int(x[p]), psi=int(psi[p]), nm=NM[b], o=o.round(3).tolist(),
                               m1=round(float(np.hypot(*m[p, b, :2])), 3), m2=round(float(np.hypot(*m[p, b, 2:])), 3))
                          for o in OBS]
    print(f"moments met to {met:.1e}")
    if met > MET:
        print("VOID: the solver did not meet the moments")
        return
    s = np.concatenate(errors)
    e = np.abs(s)
    X, B = np.array([w["x"] for w in where]), np.array([w["nm"] for w in where])
    out = dict(states=len(e), max=float(e.max()), p95=float(np.percentile(e, 95)), p50=float(np.median(e)),
               over_gate=int((e > GATE).sum()), over_gate_share=float((e > GATE).mean()),
               worst=where[int(e.argmax())], passes=bool(e.max() <= GATE), moments_met=met,
               max_by_x={str(v): float(e[X == v].max()) for v in sorted(set(X.tolist()))},
               max_by_band={f"{v:g}": float(e[B == v].max()) for v in NM})
    print(json.dumps(out, indent=1))
    (HERE / "out" / "ring_moments.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    main()
