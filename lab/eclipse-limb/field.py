"""eclipse.limb, step 1 of FIELD.md: the limb field A_b(x) and the least form that holds it.

F1–F4, the tables that failed, are in this file at 557be15 with their numbers in out/field.json.

A_b: the share of the Sun's flux that reaches a lunar point through the lowest 100 km of the clear sky's air (limb.py's
rays with the renderer's limb darkening per band, and diffuse.py's single scattering). S_b: the unbent sunlight above.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/field.py compute     (out/field_reference.npz, 2 min on 6 cores)
      lab/.venv/Scripts/python -I lab/eclipse-limb/field.py judge       (out/field_f5.json)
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


def trapezoid_weights(p):
    dp = np.zeros_like(p)
    dp[1:] += 0.5 * np.diff(p)
    dp[:-1] += 0.5 * np.diff(p)
    return dp


def direct(ray, D, au, xs, nodes=24):
    """Refracted light under TOP and unbent light over it, each (bands, x), over the whole Sun's flux."""
    a = au * AU
    rs = D * np.arcsin(L.SUN_RADIUS / a)
    gl = np.polynomial.legendre.leggauss(nodes)
    low, high = np.zeros((NB, len(xs))), np.zeros((NB, len(xs)))
    p0 = np.concatenate([np.arange(R + TOP, R + TOP + 40, 0.5), np.arange(R + TOP + 40, 12000.0, 4.0)])
    for b in range(NB):
        whole = np.pi * (np.arcsin(L.SUN_RADIUS / a) / (1 + D / a)) ** 2 * MEAN[b] * D * D
        for p, delta, trans, out in ((ray["p"][b], ray["delta"][b], np.exp(-ray["tau"][b]), low),
                                     (p0, 0.0 * p0, 1.0 + 0.0 * p0, high)):
            q = p * (1 + D / a) - D * delta
            w = trans * p * trapezoid_weights(p) / whole
            for i, x in enumerate(xs):
                on = np.abs(np.abs(q) - x) < rs
                if on.any():
                    out[b, i] = np.sum(w[on] * arcs(q[on], x, rs, DARK[b], gl))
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


def cross_sections():
    """Optical depth per unit of each column, (4, bands)."""
    _, tau_s, r_eff = F.CASES[0]
    return np.stack([F.SIGMA_R, F.SIGMA_O3, F.TILT, tau_s * F.aerosol(r_eff)[0]])


@lru_cache(maxsize=2)
def sky_rays(step=0.05, sub=2):
    """The reference's rays, each band by its own refraction, then `sub` times denser by linear interpolation."""
    h = np.arange(0.0, TOP + 1e-6, step)
    dense = np.linspace(0.0, TOP, (len(h) - 1) * sub + 1)
    sigma = cross_sections()
    out = {"p": [], "delta": [], "tau": []}
    for b in range(NB):
        p, delta, cols = columns(h, b)
        for name, v in (("p", p), ("delta", delta), ("tau", sigma[:, b] @ cols)):
            out[name].append(np.interp(dense, h, v))
    return {k: np.array(v) for k, v in out.items()}


def few_rays(m):
    """F5's rays: columns at m heights by one band's refraction (542.5 nm), the bending in proportion to the refractivity."""
    h = TOP * np.linspace(0, 1, m) ** 1.5
    p, delta, cols = columns(h, F.B550, 1200)
    k = np.array([L.refractivity(nm) for nm in BANDS])
    k0 = k[F.B550]
    n_rel = (p / (R + h) - 1.0) / k0
    return {"p": (1 + k[:, None] * n_rel) * (R + h), "delta": k[:, None] / k0 * delta, "tau": cross_sections().T @ cols}


NODE_AU = (0.9833, 1.0, 1.0167)
TEST_D = (369000.0, 394000.0)
X_TEST = np.arange(0.0, 7001.0, 20.0)


SIZES = ((64, 96), (96, 128), (128, 192), (192, 256))
X_COARSE = np.concatenate([np.arange(0.0, 100.0, 20.0), X_TEST[::10]])


def job(task):
    kind, D, au, count = task
    if kind == "F5":
        m, n = SIZES[count]
        return task, direct(few_rays(m), D, au, crowded(n, D, au), 8)[0]
    if kind == "scattered":
        return task, scattered(D)
    fine = kind.startswith("fine")
    ray = sky_rays(0.025, 4) if fine else sky_rays()
    xs = X_COARSE if fine or kind == "coarse" else X_TEST
    return task, np.stack(direct(ray, D, au, xs, 48 if fine else 24))


def compute():
    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    tasks = [("scattered", D, 1.0, 0) for D in (381600.0, *TEST_D)]
    tasks += [("test", D, au, 0) for D in TEST_D for au in NODE_AU]
    tasks += [("fine", TEST_D[0], 1.0, 0), ("coarse", TEST_D[0], 1.0, 0)]
    tasks += [("F5", D, au, i) for D in TEST_D for au in NODE_AU for i in range(len(SIZES))]
    with ProcessPoolExecutor(6) as pool:
        out = {"_".join(map(str, t)): v for t, v in pool.map(job, tasks)}
    np.savez_compressed(L.OUT / "field_reference.npz", **out)


def judge():
    ref = np.load(L.OUT / "field_reference.npz")
    scat = lambda D, x: np.exp([np.interp(x, X_S, v) for v in np.log(ref[f"scattered_{D}_1.0_0"])])
    lum = st.SOLAR_IRRADIANCE * st.CIE_Y / (st.SOLAR_IRRADIANCE * st.CIE_Y).sum()
    few = np.linspace(0, len(X_S) - 1, 8).round().astype(int)

    def scat8(D, x):  # the 8 points of F5's scattered table, made at 381 600 km and carried by D²
        v = np.log(ref["scattered_381600.0_1.0_0"][:, few] * (381600.0 / D) ** 2)
        return np.exp([np.interp(x, X_S[few], w) for w in v])

    fine, coarse = ref[f"fine_{TEST_D[0]}_1.0_0"], ref[f"coarse_{TEST_D[0]}_1.0_0"]
    c = np.abs(coarse - fine).sum(0) / (fine.sum(0) + scat(TEST_D[0], X_COARSE))
    b, i = np.unravel_index(c.argmax(), c.shape)
    res = {"reference_convergence": {"max": float(c.max()), "band_nm": float(BANDS[b]), "x_km": float(X_COARSE[i])}, "F5": {}}
    print("reference", res["reference_convergence"])
    for i, (m, n) in enumerate(SIZES):
        rows = []
        for D in TEST_D:
            for au in NODE_AU:
                low, high = ref[f"test_{D}_{au}_0"]
                A = low + scat(D, X_TEST)
                x = crowded(n, D, au)
                lnA = np.log(np.maximum(ref[f"F5_{D}_{au}_{i}"], 1e-30) + scat8(D, x))
                got = np.array([np.where(X_TEST <= x[-1], np.exp(np.interp(X_TEST, x, v)), 0.0) for v in lnA])
                eps = np.abs(got - A) / (A + high)
                ey = np.abs(lum @ (got - A)) / (lum @ (A + high))
                b, j = np.unravel_index(eps.argmax(), eps.shape)
                rows.append({"D": D, "au": au, "max": float(eps.max()), "band_nm": float(BANDS[b]), "x_km": float(X_TEST[j]),
                             "p95": float(np.quantile(eps, 0.95)), "Y_max": float(ey.max()), "Y_x_km": float(X_TEST[ey.argmax()])})
        worst = max(rows, key=lambda r: r["max"])
        res["F5"][f"{m}x{n}"] = {**worst, "states": rows}
        print(m, n, {k: round(v, 5) for k, v in worst.items()})
    D = TEST_D[0]
    low, high = ref[f"test_{D}_1.0_0"]
    s = scat(D, X_TEST)
    pick = [int(v / 20) for v in (0, 1000, 2000, 3000, 4000, 4400, 4600, 4800, 5400, 6000)]
    res["example"] = {"D": D, "x_km": X_TEST[pick].tolist(), "mag_Y": (-2.5 * np.log10(lum @ (low + s + high)))[pick].tolist(),
                      "scattered_share_Y": ((lum @ s) / (lum @ (low + s)))[pick].tolist(),
                      "scattered_share_417": (s[1] / (low + s)[1])[pick].tolist()}
    print({k: np.round(v, 3).tolist() for k, v in res["example"].items()})
    (L.OUT / "field_f5.json").write_text(json.dumps(res, indent=1), newline="\n")


if __name__ == "__main__":
    {"compute": compute, "judge": judge}[sys.argv[1]]()
