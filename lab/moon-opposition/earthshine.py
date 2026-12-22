"""Earthshine's opposition surge over the Earth's disc and its compressions (EARTHSHINE.md).
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/earthshine.py      (writes out/earthshine.json)
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from extended import DISTANCES, k, theta_E  # noqa: E402

GATE = 0.01


def lune(p, n):
    """The lit, visible part in longitude and latitude (Gauss-Legendre): x, y in Earth radii and the weight
    (n·s)(n·z) dΩ. x points toward the Sun's side; p = 0 is a full Earth."""
    g, w = np.polynomial.legendre.leggauss(n)
    lo, hi = p - np.pi / 2, np.pi / 2
    f, t = np.meshgrid(lo + (g + 1) / 2 * (hi - lo), g * np.pi / 2, indexing="ij")
    W = np.outer(w, w) * np.cos(f) * np.cos(f - p) * np.cos(t) ** 3
    return (np.cos(t) * np.sin(f)).ravel(), np.sin(t).ravel(), (W / W.sum()).ravel()


def reference(p, tE, ox, oy, n):
    x, y, w = lune(p, n)
    return np.array([np.sum(w * k(tE * np.hypot(x - a, y - b))) for a, b in zip(ox, oy)])


def moments(p):
    """Closed form: the centroid c (along x) and the second moment about it, in Earth radii."""
    L = np.pi - p
    i0 = (L * np.cos(p) + np.sin(p)) / 2                      # ∫ cos f cos(f-p)
    F = lambda f: -(np.cos(3 * f - p) / 12 + np.cos(f + p) / 4)  # noqa: E731  ∫ sin f cos f cos(f-p)
    i1 = F(np.pi / 2) - F(p - np.pi / 2)
    # ∫ sin² f cos f cos(f-p) = [∫cos p - ∫cos(4f-p)/... ] split into cos p and sin p parts
    a, b = p - np.pi / 2, np.pi / 2
    s2c2 = lambda f: f / 8 - np.sin(4 * f) / 32  # noqa: E731
    i2 = np.cos(p) * (s2c2(b) - s2c2(a)) + np.sin(p) * (np.sin(b) ** 4 - np.sin(a) ** 4) / 4
    c = (3 * np.pi / 8) * i1 / (4 / 3 * i0)
    x2 = (16 / 15) * i2 / (4 / 3 * i0)
    return c, x2 + 0.2 - c * c                                # <y²> = (4/15)/(4/3)


def table(np_, nx, ny):
    P, X, Y = np.linspace(0, np.radians(170), np_), np.linspace(-1, 1, nx), np.linspace(0, 1, ny)
    gx, gy = (a.ravel() for a in np.meshgrid(X, Y, indexing="ij"))
    T = np.array([reference(p, theta_E(384_400.0), gx, gy, 128).reshape(nx, ny) for p in P])

    def at(p, ox, oy):
        def cell(v, axis):
            u = np.clip((v - axis[0]) / (axis[1] - axis[0]), 0, len(axis) - 1 - 1e-9)
            return int(u), u - int(u)
        out = []
        for a, b in zip(ox, np.abs(oy)):
            (i, fi), (j, fj), (m, fm) = cell(p, P), cell(a, X), cell(b, Y)
            q = T[i:i + 2, j:j + 2, m:m + 2]
            out.append(np.einsum("ijk,i,j,k", q, [1 - fi, fi], [1 - fj, fj], [1 - fm, fm]))
        return np.array(out)
    return at


def main():
    az = np.radians(7 + 22.5 * np.arange(16))
    ox = np.concatenate([[0.0]] + [r * np.cos(az) for r in (0.25, 0.5, 0.75, 1)])
    oy = np.concatenate([[0.0]] + [r * np.sin(az) for r in (0.25, 0.5, 0.75, 1)])
    sizes = [(7, 5, 3), (13, 9, 5), (19, 17, 9)]
    tables = {s: table(*s) for s in sizes}
    err = {name: [] for name in ["k=1", "C0", "C1"] + [f"C2 {s}" for s in sizes]}
    conv, mom, where = 0.0, 0.0, []
    for deg in range(0, 171, 5):
        p = np.radians(deg)
        c, s2 = moments(p)
        x, y, w = lune(p, 64)
        mom = max(mom, abs(c - np.sum(w * x)), abs(s2 - (np.sum(w * (x * x + y * y)) - np.sum(w * x) ** 2)))
        for d in DISTANCES:
            tE = theta_E(d)
            K, K2 = reference(p, tE, ox, oy, 128), reference(p, tE, ox, oy, 256)
            conv = max(conv, np.abs(np.log(K2 / K)).max())
            r2 = (ox - c) ** 2 + oy**2
            got = {"k=1": np.ones_like(K), "C0": k(tE * np.sqrt(r2)), "C1": k(tE * np.sqrt(r2 + s2))}
            got |= {f"C2 {s}": tables[s](p, ox, oy) for s in sizes}
            for name, v in got.items():
                err[name].append(np.log(v / K2))
            where += [(deg, d, round(float(a), 3), round(float(b), 3)) for a, b in zip(ox, oy)]
    print(f"reference convergence {conv:.1e} (needs 1e-3); closed-form moments off by {mom:.1e}")
    assert conv <= 1e-3 and mom < 1e-9
    res = {}
    for name, e in err.items():
        e = np.concatenate(e)
        a = np.abs(e)
        res[name] = dict(max=float(a.max()), p50=float(np.median(a)), p95=float(np.percentile(a, 95)),
                         bias=float(e.mean()), worst=where[int(a.argmax())], passes=bool(a.max() <= GATE))
        print(f"{name:16s}", {q: (round(v, 4) if isinstance(v, float) else v) for q, v in res[name].items()})
    chosen = next((n for n in res if n != "k=1" and res[n]["passes"]), None)
    print("chosen:", chosen)
    (HERE / "out" / "earthshine.json").write_text(
        json.dumps(dict(convergence=float(conv), results=res, chosen=chosen), indent=1), newline="\n")


if __name__ == "__main__":
    main()
