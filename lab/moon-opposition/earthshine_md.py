"""Earthshine's surge as F(M, D) (EARTHSHINE.md, second pre-registration). Writes out/earthshine_md.json.
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/earthshine_md.py
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.optimize import linprog
from scipy.sparse import csr_matrix, hstack, vstack

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from earthshine import GATE, k, moments, reference, table, theta_E  # noqa: E402

M_RANGE, D_RANGE = (0.3, 2.1), (356_000.0, 407_000.0)
D5 = np.linspace(*D_RANGE, 5)


def states(phases, distances, radii, az0):
    az = np.radians(az0 + 22.5 * np.arange(16))
    pts = [(r * np.cos(a), r * np.sin(a)) for r in radii for a in (az if r else az[:1])]
    ox, oy = np.array(pts).T
    M, D, P, y, conv = [], [], [], [], 0.0
    for deg in phases:
        p = np.radians(deg)
        c, s2 = moments(p)
        for d in distances:
            K, K2 = (np.log(reference(p, theta_E(d), ox, oy, n)) for n in (64, 128))
            conv = max(conv, np.abs(K2 - K).max())
            M.append(np.sqrt((ox - c) ** 2 + oy**2 + s2)); D.append(np.full(ox.size, d))
            P.append(np.full(ox.size, deg)); y.append(K2)
    assert conv <= 1e-3, conv
    M, D, P, y = map(np.concatenate, (M, D, P, y))
    assert M.min() >= M_RANGE[0] and M.max() <= M_RANGE[1], (M.min(), M.max())
    return M, D, P, y


def basis(M, D, nm, nd):
    def cell(v, lo, hi, n):
        u = np.clip((v - lo) / (hi - lo) * (n - 1), 0, n - 1 - 1e-9)
        return u.astype(int), u - u.astype(int)
    i, f = cell(M, *M_RANGE, nm)
    j, g = cell(D, *D_RANGE, nd)
    r = np.arange(M.size)
    v = np.concatenate([(1 - f) * (1 - g), f * (1 - g), (1 - f) * g, f * g])
    c = np.concatenate([i * nd + j, (i + 1) * nd + j, i * nd + j + 1, (i + 1) * nd + j + 1])
    return csr_matrix((v, (np.tile(r, 4), c)), shape=(M.size, nm * nd))


def main():
    train = states(range(0, 171, 10), D5, (0, 0.25, 0.5, 0.75, 1), 0)
    hold = states(range(5, 166, 10), (D5[1:] + D5[:-1]) / 2, (0.125, 0.375, 0.625, 0.875, 1), 7)
    out = {}
    for nm, nd in ((9, 3), (9, 5), (17, 5)):
        A, y = basis(train[0], train[1], nm, nd), train[3]
        one = csr_matrix(-np.ones((y.size, 1)))
        s = linprog(np.r_[np.zeros(nm * nd), 1], A_ub=vstack([hstack([A, one]), hstack([-A, one])]).tocsr(),
                    b_ub=np.r_[y, -y], bounds=[(-1, 1)] * (nm * nd) + [(0, None)], method="highs")
        assert s.success, s.message
        row = {}
        for name, (M, D, P, t) in (("train", train), ("holdout", hold)):
            e = np.abs(basis(M, D, nm, nd) @ s.x[:-1] - t)
            w = int(e.argmax())
            row[name] = dict(max=float(e.max()), p50=float(np.median(e)), p95=float(np.percentile(e, 95)),
                             worst=dict(M=float(M[w]), D=float(D[w]), phase=int(P[w])))
        row["passes"] = max(row["train"]["max"], row["holdout"]["max"]) <= GATE
        row["nodes"] = s.x[:-1].reshape(nm, nd).round(6).tolist()
        out[f"{nm}x{nd}"] = row
        print(f"{nm}x{nd}", row["train"], row["holdout"], row["passes"])
    M, D, P, y = train
    r = y - np.log(k(theta_E(D) * M))
    floor = []
    for d in D5:
        for b in np.unique((M[D == d] / 0.01).astype(int)):
            q = (D == d) & ((M / 0.01).astype(int) == b)
            floor.append((float(np.ptp(r[q]) / 2), float(d), b / 100, sorted({int(v) for v in P[q]})))
    fl = max(floor)
    print("floor of any F(M, D):", fl)
    az = np.radians(7 + 22.5 * np.arange(16))
    ox = np.r_[0, np.outer((0.25, 0.5, 0.75, 1), np.cos(az)).ravel()]
    oy = np.r_[0, np.outer((0.25, 0.5, 0.75, 1), np.sin(az)).ravel()]
    T, tE = table(19, 17, 9), theta_E(384_400.0)
    c2 = max(np.abs(np.log(T(np.radians(g), ox, oy) / reference(np.radians(g), tE, ox, oy, 128))).max()
             for g in range(0, 171, 5))
    print(f"C2 19x17x9 at its own distance: max {c2:.4f}")
    chosen = next((n for n, v in out.items() if v["passes"]), None)
    print("chosen:", chosen)
    (HERE / "out" / "earthshine_md.json").write_text(json.dumps(
        dict(tables=out, floor=fl, c2_at_own_distance=float(c2), chosen=chosen), indent=1), newline="\n")


main()
