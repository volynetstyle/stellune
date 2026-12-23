"""M2 as one formula and a small table per phase (BUILD.md, "The law"): out/law.json, inputs of the renderer.

    python -I lab/moon-surface/law.py
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import epic as E  # noqa: E402

sp = E.sp
PHASES = (0, 1.55, 5, 10, 30, 60, 90, 120, 150)
SIZES = ((8, 5), (12, 7), (16, 9), (24, 13), (32, 17))


def six(p, k, mu0, mu, g):
    q = {n: v[:, None] for n, v in p.items()}
    return (k[:, None] * sp.hapke(q, mu0[None], mu[None], np.cos(g), "back", "iso2002")).sum(axis=0)


def one(p, mu0, mu, g):
    return sp.hapke(p, mu0, mu, np.cos(g), "back", "iso2002")


def cells(nu, nv):
    """Nodes in photometric longitude (terminator → bright limb) and latitude (equator → cusp), both 0…1."""
    return np.linspace(0, 1, nu), np.linspace(0, 1, nv)


def table(p, g, nu, nv):
    """F = P / (μ0/(μ0 + μ)) at the nodes; the edges, where the ratio is a limit, are taken just inside."""
    u, v = np.meshgrid(*cells(nu, nv), indexing="ij")
    e = 1e-3
    u, v = np.clip(u, e, 1 - e), np.clip(v, 0, 1 - e)
    lon, lat = -np.pi / 2 + g + u * (np.pi - g), v * np.pi / 2  # longitude from the observer, toward the Sun
    mu, mu0 = np.cos(lat) * np.cos(lon), np.cos(lat) * np.cos(lon - g)
    return one(p, mu0.ravel(), mu.ravel(), g).reshape(u.shape) * ((mu0 + mu) / mu0)


def read(F, u, v):
    nu, nv = F.shape
    a, b = np.clip(u, 0, 1) * (nu - 1), np.clip(v, 0, 1) * (nv - 1)
    i, j = np.minimum(a.astype(int), nu - 2), np.minimum(b.astype(int), nv - 2)
    s, t = a - i, b - j
    return (1 - s) * ((1 - t) * F[i, j] + t * F[i, j + 1]) + s * ((1 - t) * F[i + 1, j] + t * F[i + 1, j + 1])


def disc():
    n = int(np.ceil(1 / sp.PATCH)) * 8
    q = (np.arange(-n, n) + 0.5) * sp.PATCH / 8
    x, y = (a.ravel() for a in np.meshgrid(q, q))
    on = x * x + y * y < 1
    return x[on], y[on]


def compare(law, want, x, y, lit):
    keys = (np.floor(x / sp.PATCH) * 1000 + np.floor(y / sp.PATCH)).astype(int)
    _, i = np.unique(keys, return_inverse=True)
    use = np.bincount(i, lit.astype(float)) >= 0.9 * 64
    a, b = (np.bincount(i, np.where(lit, v, 0))[use] for v in (law, want))
    # Normalised to the whole lit disc, as the renderer normalises to ROLO.
    q = a / np.where(lit, law, 0).sum() / (b / np.where(lit, want, 0).sum()) - 1
    return float(np.sqrt(np.mean(q**2))), float(np.abs(q).max()), int(use.sum())


def main():
    s = E.Surface()
    k = s.k
    # One set: the bands' medians weighted by their share of the light at 30°, 0°, 30°.
    light = k * sp.hapke(s.global_p, *sp.fixed_geometry(30, 0, 30), "back", "iso2002")
    p = {n: float((light * v).sum() / light.sum()) for n, v in s.global_p.items()}
    print("one set", {n: round(v, 5) for n, v in p.items()})
    x, y = disc()
    z = np.sqrt(1 - x * x - y * y)
    rows, passed = [], {}
    for g_deg in PHASES:
        g = np.radians(g_deg)
        mu, mu0 = z, x * np.sin(g) + z * np.cos(g)
        lit = mu0 > 0
        m0 = np.clip(mu0, 1e-6, 1)
        want = six(s.global_p, k, m0, mu, g)
        formula = one(p, m0, mu, g)
        u, v = (np.arctan2(x, z) + np.pi / 2 - g) / (np.pi - g), np.abs(np.arcsin(y)) / (np.pi / 2)
        row = dict(g=g_deg, formula=compare(formula, want, x, y, lit), old=compare(m0 / (m0 + mu), want, x, y, lit))
        for size in SIZES:
            row[f"{size[0]}x{size[1]}"] = r = compare(read(table(p, g, *size), u, v) * m0 / (m0 + mu), want, x, y, lit)
            passed[size] = passed.get(size, True) and r[0] <= 0.005 and r[1] <= 0.01
        rows.append(row)
        print(f"g {g_deg:6}", " ".join(f"{n} {100 * r[0]:.2f}/{100 * r[1]:.2f}%" for n, r in row.items() if n != "g"), row["formula"][2])
    chosen = next((size for size in SIZES if passed[size]), None)
    print("chosen", chosen)
    pick = [(30, 0, 30), (5, 5, 0), (60, 30, 60), (70, 40, 90), (20, 60, 50)]
    check = [dict(i=i, e=e, g=g, r=float(one(p, np.cos(np.radians(i)), np.cos(np.radians(e)), np.radians(g)))) for i, e, g in pick]
    tables = {str(g): np.round(table(p, np.radians(g), *(chosen or SIZES[-1])), 9).tolist() for g in (0, 5, 90)}
    (HERE / "out/law.json").write_text(json.dumps(dict(parameters=p, theta_bar_deg=23.657, chosen=chosen, rows=rows, check=check, tables=tables), indent=1) + "\n",
                                       encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
