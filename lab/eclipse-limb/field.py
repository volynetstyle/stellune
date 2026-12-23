"""eclipse.limb, step 1 of FIELD.md: the limb field A_b(x) and the least table that holds it.

A_b: the share of the Sun's flux that reaches a lunar point through the lowest 100 km of the clear sky's air (limb.py's
rays with the renderer's limb darkening per band, and diffuse.py's single scattering). S_b: the unbent sunlight above.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/field.py compute     (out/field_reference.npz, about 1 min on 4 cores)
      lab/.venv/Scripts/python -I lab/eclipse-limb/field.py judge       (out/field.json)
"""
import json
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


@lru_cache(maxsize=2)
def sky_rays(step=None):
    L.H0 = np.arange(0.0, 100.0 + 1e-6, step or 0.05)
    _, tau_s, r_eff = F.CASES[0]
    return L.rays(tau_s, F.aerosol(r_eff)[0])


NODE_D, NODE_AU = (356500.0, 381600.0, 406700.0), (0.9833, 1.0, 1.0167)
TEST_D = (369000.0, 394000.0)
COUNTS = (64, 96, 128, 192)
X_TEST = np.arange(0.0, 7001.0, 20.0)


def job(task):
    kind, D, au, count = task
    if kind == "scattered":
        return task, scattered(D)
    ray = sky_rays(0.025 if kind == "fine" else None)
    xs = to_x(np.linspace(0, 1, count), D, au) if kind == "node" else X_TEST[::10] if kind in ("fine", "coarse") else X_TEST
    return task, np.stack(direct(ray, D, au, xs, 48 if kind == "fine" else 24))


def compute():
    tasks = [("scattered", D, 1.0, 0) for D in (*NODE_D, *TEST_D)]
    tasks += [("node", D, au, n) for D in NODE_D for au in NODE_AU for n in COUNTS]
    tasks += [("test", D, au, 0) for D in TEST_D for au in NODE_AU]
    tasks += [("fine", TEST_D[0], 1.0, 0), ("coarse", TEST_D[0], 1.0, 0)]
    with ProcessPoolExecutor(4) as pool:
        out = {"_".join(map(str, t)): v for t, v in pool.map(job, tasks)}
    np.savez_compressed(L.OUT / "field_reference.npz", **out)


def judge():
    ref = np.load(L.OUT / "field_reference.npz")
    scat = lambda D, x: np.array([np.interp(x, X_S, v) for v in ref[f"scattered_{D}_1.0_0"]])
    lum = st.SOLAR_IRRADIANCE * st.CIE_Y / (st.SOLAR_IRRADIANCE * st.CIE_Y).sum()

    def table(D, au, n):
        return np.log(np.maximum(ref[f"node_{D}_{au}_{n}"][0] + scat(D, to_x(np.linspace(0, 1, n), D, au)), 1e-30))

    def between(nodes, v, make):
        k = min(max(np.searchsorted(nodes, v) - 1, 0), len(nodes) - 2)
        f = (v - nodes[k]) / (nodes[k + 1] - nodes[k])
        return (1 - f) * make(nodes[k]) + f * make(nodes[k + 1])

    forms = {
        "F1": lambda D, au, n: table(381600.0, 1.0, n),
        "F2": lambda D, au, n: between((356500.0, 406700.0), D, lambda d: table(d, 1.0, n)),
        "F3": lambda D, au, n: between(NODE_D, D, lambda d: table(d, 1.0, n)),
        "F4": lambda D, au, n: between((0.9833, 1.0167), au, lambda s: between(NODE_D, D, lambda d: table(d, s, n))),
    }
    fine, coarse = ref[f"fine_{TEST_D[0]}_1.0_0"], ref[f"coarse_{TEST_D[0]}_1.0_0"]
    total = lambda a: a[0] + scat(TEST_D[0], X_TEST[::10]) + a[1]
    res = {"reference_convergence": float(np.abs(coarse[0] - fine[0]).__truediv__(total(fine)).max()), "forms": {}}
    for name, form in forms.items():
        for n in COUNTS:
            rows = []
            for D in TEST_D:
                for au in NODE_AU:
                    low, high = ref[f"test_{D}_{au}_0"]
                    A = low + scat(D, X_TEST)
                    u = to_u(X_TEST, D, au)
                    lnA = form(D, au, n)
                    got = np.array([np.where(u <= 1, np.exp(np.interp(u, np.linspace(0, 1, n), v)), 0.0) for v in lnA])
                    eps = np.abs(got - A) / (A + high)
                    ey = np.abs(lum @ (got - A)) / (lum @ (A + high))
                    b, i = np.unravel_index(eps.argmax(), eps.shape)
                    rows.append({"D": D, "au": au, "max": float(eps.max()), "band_nm": float(BANDS[b]), "x_km": float(X_TEST[i]),
                                 "p95": float(np.quantile(eps, 0.95)), "Y_max": float(ey.max())})
            worst = max(rows, key=lambda r: r["max"])
            res["forms"][f"{name}/{n}"] = {**worst, "Y_max_all": max(r["Y_max"] for r in rows)}
            print(name, n, {k: round(v, 5) for k, v in worst.items()})
    D = 381600.0
    n = 192
    x = to_x(np.linspace(0, 1, n), D, 1.0)
    low, _ = ref[f"node_{D}_1.0_{n}"]
    s = scat(D, x)
    res["example"] = {"D": D, "x_km": x[::12].tolist(), "mag_Y": (-2.5 * np.log10(lum @ (low + s)))[::12].tolist(),
                      "scattered_share_Y": ((lum @ s) / (lum @ (low + s)))[::12].tolist(),
                      "scattered_share_417": (s[1] / (low + s)[1])[::12].tolist()}
    print("reference convergence", res["reference_convergence"])
    (L.OUT / "field.json").write_text(json.dumps(res, indent=1), newline="\n")


if __name__ == "__main__":
    {"compute": compute, "judge": judge}[sys.argv[1]]()
