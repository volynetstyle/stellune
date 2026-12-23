"""eclipse.limb, step 1 of FIELD.md: the limb field A_b(x) and the least form that holds it.

F1–F4, the tables that failed, are in this file at 557be15 with their numbers in out/field.json; F5 at db19e40, in out/field_f5.json. Now: F6.

A_b: the share of the Sun's flux that reaches a lunar point through the lowest 100 km of the clear sky's air (limb.py's
rays with the renderer's limb darkening per band, and diffuse.py's single scattering). S_b: the unbent sunlight above.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/field.py compute     (out/field_f6.npz; in CI, .github/workflows/lab.yml)
      lab/.venv/Scripts/python -I lab/eclipse-limb/field.py judge       (out/field_f6.json)
"""
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import diffuse as F  # noqa: E402
import limb as L  # noqa: E402

R, AU, NB, BANDS, st = L.R, L.AU, L.NB, L.BANDS, L.st
TOP = 100.0  # km: under it the light belongs to the limb, over it to the Sun
WGS84_A, WGS84_B = 6378.137, 6356.752

# ---- the Sun: I(mu) / I(1) per band, src/physics/sources.ts limbDarkening ------------------------------------
MU = np.linspace(0.0, 1.0, 4097)
_x = lambda nm, t: (14387768.8 / (nm * 5772.0)) / (0.75 * (t + 2 / 3)) ** 0.25
DARK = np.array([np.expm1(_x(nm, 1.0)) / np.expm1(_x(nm, MU)) for nm in BANDS])
MEAN = 2 * np.trapezoid(DARK * MU, MU, axis=1)  # over the projected disc


def angles(D, au):
    """Angular radii of the Earth's sphere and of the Sun from a point near the axis, and km from the axis per radian."""
    a = au * AU
    return np.arcsin(R / D), np.arcsin(L.SUN_RADIUS / (a + D)), 1.0 / (1.0 / D - 1.0 / (a + D))


def to_x(u, D, au, umbra_share=0.625):
    """The table's coordinate u in [0, 1] to km: the umbra in t up to umbra_share, then d from -1 to its end."""
    e, s, km = angles(D, au)
    end = (np.arcsin((R + TOP) / D) - e) / s + 1.0
    sep = np.where(u <= umbra_share, u / umbra_share * (e - s),
                   e + s * (-1.0 + (u - umbra_share) / (1 - umbra_share) * (end + 1.0)))
    return sep * km


def to_u(x, D, au, umbra_share=0.625):
    e, s, km = angles(D, au)
    end = (np.arcsin((R + TOP) / D) - e) / s + 1.0
    sep = x / km
    return np.where(sep <= e - s, umbra_share * sep / (e - s),
                    umbra_share + (1 - umbra_share) * ((sep - e) / s + 1.0) / (end + 1.0))


EDGE = 60.0  # km, the width around the umbra's edge where F5's nodes crowd


def crowded(n, D, au):
    """F5's nodes along the shadow: equal steps of asinh about the umbra's edge, km."""
    e, s, km = angles(D, au)
    edge, end = (e - s) * km, (np.arcsin((R + TOP) / D) + s) * km
    return edge + EDGE * np.sinh(np.linspace(np.arcsinh(-edge / EDGE), np.arcsinh((end - edge) / EDGE), n))


def arcs(q, x, rs, dark, gl):
    """The integral of the Sun's radiance over the azimuths in which impact q reaches x (L(centre) = 1)."""
    q = np.abs(q)[:, None]
    if x < 1e-6:
        a = np.where(q < rs, np.pi, 0.0)
    else:
        a = np.arccos(np.clip((q * q + x * x - rs * rs) / np.maximum(2.0 * q * x, 1e-12), -1.0, 1.0))
    v = 0.5 * (gl[0] + 1.0)
    phi = a * 0.5 * (1.0 - np.cos(np.pi * v))[None, :]
    w = a * 0.5 * np.pi * (np.sin(np.pi * v) * 0.5 * gl[1])[None, :]
    rho2 = np.clip((q * q + x * x - 2.0 * q * x * np.cos(phi)) / (rs * rs), 0.0, 1.0)
    mu = np.sqrt(1.0 - rho2) * 4096
    i = np.minimum(mu.astype(int), 4095)
    return 2.0 * np.sum((dark[i] + (mu - i) * (dark[i + 1] - dark[i])) * w, axis=1)


def cells(q, x, rs, sub, cut):
    """Where to sample between neighbouring rays: cell numbers, places in the cell (0 to 1) and shares of it.

    A cell in which a circle about the shadow's axis starts or stops to touch the solar disc (|q| = |rs - x| or rs + x), or
    the whole change between the two when it takes a few cells only, gets `cut` samples; the others that see the Sun, `sub`.
    """
    lo, hi = np.minimum(q[:-1], q[1:]), np.maximum(q[:-1], q[1:])
    near = np.where((lo < 0) & (hi > 0), 0.0, np.minimum(np.abs(lo), np.abs(hi)))
    far = np.maximum(np.abs(lo), np.abs(hi))
    b1, b2 = abs(rs - x), rs + x
    sees = (near < b2) & ((far > x - rs) if x > rs else True)
    edge = ((near <= b1) & (far >= b1)) | ((near <= b2) & (far >= b2))
    if x < 200.0:
        edge |= (far >= b1) & (near <= b2)
    n = np.where(sees, np.where(edge, cut, sub), 0)
    i = np.repeat(np.arange(len(n)), n)
    k = np.arange(len(i)) - np.repeat(np.cumsum(n) - n, n)
    return i, (k + 0.5) / n[i], 1.0 / n[i]


def direct(ray, D, au, xs, nodes=24, sub=4, cut=64):
    """Refracted light under TOP and unbent light over it, each (bands, x), over the whole Sun's flux."""
    a = au * AU
    rs = D * np.arcsin(L.SUN_RADIUS / a)
    gl = np.polynomial.legendre.leggauss(nodes)
    low, high = np.zeros((NB, len(xs))), np.zeros((NB, len(xs)))
    p0 = np.concatenate([np.arange(R + TOP, R + TOP + 40, 0.5), np.arange(R + TOP + 40, 12000.0, 4.0)])
    for b in range(NB):
        whole = np.pi * (np.arcsin(L.SUN_RADIUS / a) / (1 + D / a)) ** 2 * MEAN[b] * D * D
        for p, delta, tau, out in ((ray["p"][b], ray["delta"][b], ray["tau"][b], low), (p0, 0.0 * p0, 0.0 * p0, high)):
            q = p * (1 + D / a) - D * delta
            for i, x in enumerate(xs):
                c, f, w = cells(q, x, rs, sub, cut)
                if len(c):
                    at = lambda v: v[c] + f * (v[c + 1] - v[c])
                    out[b, i] = np.sum(w * (p[c + 1] - p[c]) / whole * at(p) * np.exp(-at(tau)) * arcs(at(q), x, rs, DARK[b], gl))
    return low, high


X_S = np.concatenate([np.arange(0.0, 5000.0, 400.0), np.arange(5000.0, 8801.0, 950.0)])
_g = None


def scattered(D):
    """Single scattering at X_S, (bands, x). diffuse.py for its first case, at the distance D."""
    global _g
    _g = F.sun_table() if _g is None else _g
    F.D = D
    P = F.paths()
    _, tau_s, r_eff = F.CASES[0]
    tau_red = np.tensordot(np.array([F.SIGMA_R[-1], F.SIGMA_O3[-1], F.TILT[-1], 0.0]), P["out_cols"], 1)
    return F.scatter(P, X_S, F.NPHI, F.make_source(_g, [(tau_s, *F.aerosol(r_eff))]), tau_red < 40.0).T


def columns(h0, nm_index, nt=2500):
    """_columns in blocks of heights, so that a fine run fits in memory."""
    parts = [_columns(h0[i:i + 200], nm_index, nt) for i in range(0, len(h0), 200)]
    return tuple(np.concatenate(v, axis=-1) for v in zip(*parts))


def _columns(h0, nm_index, nt):
    """Rays by closest approach h0 at one band's refraction: p, bending, and the columns of air, ozone (m^-3 km) and aerosol.

    limb.py's quadrature with the integrand's limit at the closest approach (0/0), as diffuse.py's paths() has it.
    """
    k = L.refractivity(BANDS[nm_index])
    t = np.linspace(0.0, np.sqrt(125.0), nt)
    r0 = (R + h0)[:, None]
    r = r0 + t[None, :] ** 2
    h = np.minimum(r - R, L.H[-1])
    n = 1.0 + k * np.interp(h, L.H, L.N_AIR) / L.N_STD
    dn = k * np.interp(h, L.H, np.gradient(L.N_AIR, L.H)) / L.N_STD
    p = n[:, :1] * r0
    with np.errstate(divide="ignore", invalid="ignore"):
        inv = 2.0 * t / np.sqrt(np.maximum(n * n * r * r - p * p, 0.0))
    inv[:, 0] = 2 * inv[:, 1] - inv[:, 2]
    delta = -2.0 * p[:, 0] * np.trapezoid(dn / n * inv, t, axis=1)
    ds = n * r * inv
    comp = [L.N_AIR, F.OZONE, F.TROP550, F.STRAT1]
    return p[:, 0], delta, np.array([2.0 * np.trapezoid(np.interp(h, L.H, c) * ds, t, axis=1) for c in comp])


@lru_cache(maxsize=1)
def cross_sections():
    """Optical depth per unit of each column, (4, bands)."""
    _, tau_s, r_eff = F.CASES[0]
    return np.stack([F.SIGMA_R, F.SIGMA_O3, F.TILT, tau_s * F.aerosol(r_eff)[0]])


CACHE = Path(__file__).resolve().parent / "data" / "field"


def band_rays(task, h=None):
    """One band's rays by its own refraction: (p, bending, optical depth) by closest approach."""
    step, nt, b = task
    p, delta, cols = columns(np.arange(0.0, TOP + 1e-6, step) if h is None else h, b, nt)
    return np.stack([p, delta, cross_sections()[:, b] @ cols])


def make_rays(pool, step, nt):
    """The oracle's rays, kept on disk between runs of this file (data/ is not tracked)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    r = np.array(list(pool.map(band_rays, [(step, nt, b) for b in range(NB)])))
    np.savez(CACHE / f"rays_{step}_{nt}.npz", p=r[:, 0], delta=r[:, 1], tau=r[:, 2])


@lru_cache(maxsize=2)
def sky_rays(step=0.05, nt=2500):
    r = np.load(CACHE / f"rays_{step}_{nt}.npz")
    return {k: r[k] for k in ("p", "delta", "tau")}


TROPOPAUSE = 11.0  # km, where US 1976 breaks its temperature gradient (limb.py)


def f6_rays():
    """F6's rays: 192 heights and the tropopause, each band by its own refraction, read linearly every 0.05 km."""
    h = np.union1d(TOP * np.linspace(0, 1, 192) ** 1.5, [TROPOPAUSE])
    dense = np.arange(0.0, TOP + 1e-6, 0.05)
    r = np.array([band_rays((None, 2500, b), h) for b in range(NB)])
    p, delta, tau = (np.array([np.interp(dense, h, row) for row in r[:, k]]) for k in range(3))
    return {"p": p, "delta": delta, "tau": tau}


NODE_AU = (0.9833, 1.0, 1.0167)
TEST_D = (369000.0, 394000.0)
X_TEST = np.arange(0.0, 7001.0, 20.0)


NODES = 256
SCAT_D = (356500.0, 406700.0)


def job(task):
    kind, D, au, part = task
    if kind == "scattered":
        return scattered(D)
    ray, xs = (f6_rays(), crowded(NODES, D, au)) if kind == "F6" else (sky_rays(), X_TEST)
    return np.stack(direct(ray, D, au, xs[part::3]))


def compute():
    states = [(D, au) for D in TEST_D for au in NODE_AU]
    keys = [("scattered", D, 1.0, 0) for D in (*TEST_D, *SCAT_D)]
    keys += [(kind, D, au, k) for kind in ("F6", "oracle") for D, au in states for k in range(3)]
    with ProcessPoolExecutor(min(6, os.cpu_count() or 1)) as pool:
        if not (CACHE / "rays_0.05_2500.npz").exists():
            make_rays(pool, 0.05, 2500)
        got = dict(zip(keys, pool.map(job, keys)))
    out = {f"scattered_{D}": got["scattered", D, 1.0, 0] for D in (*TEST_D, *SCAT_D)}
    for kind in ("F6", "oracle"):
        for D, au in states:
            parts = [got[kind, D, au, k] for k in range(3)]
            whole = np.empty((2, NB, sum(v.shape[2] for v in parts)))
            for k, v in enumerate(parts):
                whole[:, :, k::3] = v
            out[f"{kind}_{D}_{au}"] = whole
    np.savez_compressed(L.OUT / "field_f6.npz", **out)


def judge():
    ref = np.load(L.OUT / "field_f6.npz")
    lum = st.SOLAR_IRRADIANCE * st.CIE_Y / (st.SOLAR_IRRADIANCE * st.CIE_Y).sum()
    ln_s = {D: np.log(ref[f"scattered_{D}"]) for D in (*TEST_D, *SCAT_D)}
    read = lambda v, x: np.exp([np.interp(x, X_S, row) for row in v])
    rows, worst_by_x = [], np.zeros(len(X_TEST))
    for D in TEST_D:
        share = (D - SCAT_D[0]) / (SCAT_D[1] - SCAT_D[0])
        table = (1 - share) * ln_s[SCAT_D[0]] + share * ln_s[SCAT_D[1]]
        for au in NODE_AU:
            low, high = ref[f"oracle_{D}_{au}"]
            A = low + read(ln_s[D], X_TEST)
            x = crowded(NODES, D, au)
            ln_a = np.log(np.maximum(ref[f"F6_{D}_{au}"][0], 1e-30) + read(table, x))
            got = np.array([np.where(X_TEST <= x[-1], np.exp(np.interp(X_TEST, x, v)), 0.0) for v in ln_a])
            eps = np.abs(got - A) / (A + high)
            ey = np.abs(lum @ (got - A)) / (lum @ (A + high))
            worst_by_x = np.maximum(worst_by_x, eps.max(0))
            b, j = np.unravel_index(eps.argmax(), eps.shape)
            rows.append({"D": D, "au": au, "max": float(eps.max()), "band_nm": float(BANDS[b]), "x_km": float(X_TEST[j]),
                         "p95": float(np.quantile(eps, 0.95)), "Y_max": float(ey.max()), "Y_x_km": float(X_TEST[ey.argmax()])})
            print({k: round(v, 5) for k, v in rows[-1].items()})
    top = max(r["max"] for r in rows)
    res = {"gate": 0.01, "max": top, "passed": bool(top <= 0.01), "states": rows,
           "x_km": X_TEST.tolist(), "worst_over_states_and_bands": worst_by_x.round(6).tolist()}
    (L.OUT / "field_f6.json").write_text(json.dumps(res, indent=1), newline="\n")
    print("max", top, "PASSED" if res["passed"] else "FAILED")


if __name__ == "__main__":
    {"compute": compute, "judge": judge}[sys.argv[1]]()
