"""The spatial-colour oracle: is the Moon's reflectance separable, ρ(x, λ) ≈ Y(x) · ρ_ROLO(λ), to within the
observed colour's budget? See PREREGISTRATION.md (frozen before any pixel was read); this file implements it.

Inputs: inputs/wac/{mdrhap,emp}_0p5.npz (reduce_wac.py, run in CI), the Hapke parameter maps in data/params/
(fetch.sh), lab/eclipse-limb's limb.py and out/diffuse.json (the eclipse's incident light, Stellune's clear
atmosphere), lab/moon-colour/stellune.py (the renderer's CIE, solar and ROLO tables), public/textures/moon.jpg.

Run:  lab/.venv/Scripts/python -I lab/moon-spatial-colour/spatial.py      (writes out/spatial.json, out/report.md)
"""
import hashlib
import itertools
import json
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
LAB = HERE.parent
sys.path.insert(0, str(LAB / "moon-colour"))
sys.path.insert(0, str(LAB / "eclipse-limb"))
import stellune as st  # noqa: E402
import limb as L  # noqa: E402

INPUTS, OUT = HERE / "inputs" / "wac", HERE / "out"
PARAMS = HERE / "data" / "params" / "WAC_HAPKEPARAMMAP_7BAND.IMG"
PARAMS_MD5 = "650101b79b84fffc812c26cd96a5cb66"  # the PDS4 label's
PARAMS_OFFSET = 7200  # the PDS3 header's ^IMAGE (the PDS4 label's 1440 is wrong: PREREGISTRATION.md, amendments)
WAC_NM = np.array([321.0, 360.0, 415.0, 566.0, 604.0, 643.0, 689.0])
THETA_BAR = np.radians(23.657)
BUDGET = 0.004
R_MOON_KM = 1737.4
PATCH = 2.0 / 31.1  # 1′ on a disc 31.1′ across, in Moon radii
SUB = 8  # samples per patch side

GRID = np.arange(380, 781, 1.0)
CMF = st.cie_on(GRID)
SOLAR = st.SOLAR_IRRADIANCE[np.clip(((GRID - 380) // st.BAND_WIDTH_NM).astype(int), 0, 15)]
BAND_OF_NM = np.clip(((GRID - 380) // st.BAND_WIDTH_NM).astype(int), 0, 15)


# --- Hapke (2012) -----------------------------------------------------------------------------------------------
def phase_function(b, c, cos_g, lobe):
    back = (1 - b * b) / (1 - 2 * b * cos_g + b * b) ** 1.5
    fwd = (1 - b * b) / (1 + 2 * b * cos_g + b * b) ** 1.5
    return (1 + c) / 2 * back + (1 - c) / 2 * fwd if lobe == "back" else (1 + c) / 2 * fwd + (1 - c) / 2 * back


def h_function(x, w, form):
    gamma = np.sqrt(1 - w)
    if form == "1981":
        return (1 + 2 * x) / (1 + 2 * gamma * x)
    r0 = (1 - gamma) / (1 + gamma)
    with np.errstate(divide="ignore", invalid="ignore"):
        log = np.where(x > 0, x * np.log((1 + x) / np.maximum(x, 1e-300)), 0.0)
    return 1 / (1 - w * (x * r0 + (1 - 2 * r0 * x) / 2 * log))


def legendre(n_max, x):
    p = [np.ones_like(x), x]
    for n in range(1, n_max):
        p.append(((2 * n + 1) * x * p[n] - n * p[n - 1]) / (n + 1))
    return p


def anisotropic_terms(b, c, lobe, mu0, mu, n_max=25):
    """Hapke (2002): P(μ0), P(μ) and P̄ for the double HG, with b_n on P_n(cos g). Only odd n count (A_n = 0 for
    even n), and for odd n the double HG gives b_n = ±c (2n+1) b^n: + when c weights the backward lobe."""
    p0, p1 = legendre(n_max, mu0), legendre(n_max, mu)
    P0, P1, Pbar = np.ones_like(mu0), np.ones_like(mu), np.ones_like(b)
    sign = 1.0 if lobe == "back" else -1.0
    for n in range(1, n_max + 1, 2):
        a_n = (-1) ** ((n + 1) // 2) / n * np.prod(np.arange(1, n + 1, 2.0)) / np.prod(np.arange(2, n + 2, 2.0))
        b_n = sign * c * (2 * n + 1) * b**n
        P0 = P0 + a_n * b_n * p0[n]
        P1 = P1 + a_n * b_n * p1[n]
        Pbar = Pbar + a_n * a_n * b_n
    return P0, P1, Pbar


@np.errstate(divide="ignore", invalid="ignore")
def roughness(mu0, mu, cos_g):
    """Hapke's (1984, 2012) shadowing: (μ0e, μe, S). Vectorised; i or e = 0 handled (ψ is then irrelevant)."""
    t = np.tan(THETA_BAR)
    chi = 1 / np.sqrt(1 + np.pi * t * t)
    i, e = np.arccos(np.clip(mu0, -1, 1)), np.arccos(np.clip(mu, -1, 1))
    si, se = np.sin(i), np.sin(e)
    with np.errstate(divide="ignore", invalid="ignore"):
        cos_psi = np.where(si * se > 1e-12, (cos_g - mu0 * mu) / (si * se), 1.0)
        psi = np.arccos(np.clip(cos_psi, -1, 1))
        e1 = lambda x: np.where(x > 0, np.exp(-2 / (np.pi * t * np.tan(x))), 0.0)  # noqa: E731
        e2 = lambda x: np.where(x > 0, np.exp(-1 / (np.pi * t * t * np.tan(x) ** 2)), 0.0)  # noqa: E731
        f = np.exp(-2 * np.tan(np.minimum(psi, np.pi - 1e-9) / 2))
    E1i, E1e, E2i, E2e = e1(i), e1(e), e2(i), e2(e)
    s2 = np.sin(psi / 2) ** 2
    mu00 = chi * (mu0 + si * t * E2i / (2 - E1i))
    mue0 = chi * (mu + se * t * E2e / (2 - E1e))
    first = i <= e
    d1 = 2 - E1e - psi / np.pi * E1i
    d2 = 2 - E1i - psi / np.pi * E1e
    mu0e = np.where(first, chi * (mu0 + si * t * (cos_psi * E2e + s2 * E2i) / d1),
                    chi * (mu0 + si * t * (E2i - s2 * E2e) / d2))
    mue = np.where(first, chi * (mu + se * t * (E2e - s2 * E2i) / d1),
                   chi * (mu + se * t * (cos_psi * E2i + s2 * E2e) / d2))
    tail = np.where(first, chi * mu0 / mu00, chi * mu / mue0)
    S = (mue / mue0) * (mu0 / mu00) * chi / (1 - f + f * tail)
    return mu0e, mue, S


def hapke(p, mu0, mu, cos_g, lobe, ms):
    """Bidirectional reflectance r (sr⁻¹); I/F = π r. p: dict of w, b, c, bs0, hs (broadcastable arrays)."""
    w, b, c, bs0, hs = p["w"], p["b"], p["c"], p["bs0"], p["hs"]
    mu0e, mue, S = roughness(mu0, mu, cos_g)
    g = np.arccos(np.clip(cos_g, -1, 1))
    Bs = 1 / (1 + np.tan(g / 2) / hs)
    single = phase_function(b, c, cos_g, lobe) * (1 + bs0 * Bs)
    H0, H1 = h_function(mu0e, w, "1981" if ms == "iso1981" else "2002"), h_function(mue, w, "1981" if ms == "iso1981" else "2002")
    if ms == "aniso2002":
        P0, P1, Pbar = anisotropic_terms(b, c, lobe, mu0e, mue)
        M = P0 * (H1 - 1) + P1 * (H0 - 1) + Pbar * (H1 - 1) * (H0 - 1)
    else:
        M = H0 * H1 - 1
    return w / (4 * np.pi) * mu0e / (mu0e + mue) * (single + M) * S


def fixed_geometry(i_deg, e_deg, g_deg):
    return np.cos(np.radians(i_deg)), np.cos(np.radians(e_deg)), np.cos(np.radians(g_deg))


# --- inputs ------------------------------------------------------------------------------------------------------
def load_params():
    raw = PARAMS.read_bytes()
    assert hashlib.md5(raw).hexdigest() == PARAMS_MD5
    a = np.frombuffer(raw, "<f4", 63 * 140 * 360, PARAMS_OFFSET).reshape(7, 9, 140, 360).astype(np.float64)
    a[a < -1e30] = np.nan
    names = ("w", "b", "c", "bc0", "hc", "bs0", "hs", "theta", "phi")
    p = {n: a[:, k] for k, n in enumerate(names)}
    # The README's fixed values, a reading check (not a choice). φ is stored as 0, not the README's 1.0: in Hapke
    # (2012) K = −ln(1 − 1.209 φ^(2/3)) / (1.209 φ^(2/3)) → 1 as φ → 0, so the file means K = 1, as used here.
    fixed = dict(bc0=0.0, hc=1.0, theta=23.657, phi=0.0)
    for n, v in fixed.items():
        assert np.allclose(p[n][np.isfinite(p[n])], v, atol=1e-3), (n, np.nanmin(p[n]), np.nanmax(p[n]))
    return {n: p[n] for n in ("w", "b", "c", "bs0", "hs")}


def load_grid(name):
    z = np.load(INPUTS / f"{name}_0p5.npz")
    return dict(mean=z["mean"], valid=z["valid"].astype(float), pixels=z["pixels"].astype(float),
                lat_edges=z["lat_edges"], lon_edges=z["lon_edges"])


def to_1deg(g, shift):
    """1° cells from 2 × 2 of the 0.5° cells, starting `shift` half-cells in (0: on integers, 1: on half-integers)."""
    s = np.nan_to_num(g["mean"] * g["valid"])

    def pool(a):
        a = a[:, shift:, shift:]
        nl, nc = (a.shape[1] // 2) * 2, (a.shape[2] // 2) * 2
        a = a[:, :nl, :nc]
        return a.reshape(a.shape[0], nl // 2, 2, nc // 2, 2).sum(axis=(2, 4))
    total, valid, pixels = pool(s), pool(g["valid"]), pool(g["pixels"])
    mean = np.where((pixels > 0) & (valid >= 0.5 * pixels), total / np.maximum(valid, 1), np.nan)
    lat0, lon0 = g["lat_edges"][shift], g["lon_edges"][shift]
    lat_c = lat0 + 0.5 + np.arange(mean.shape[1])
    lon_c = lon0 + 0.5 + np.arange(mean.shape[2])
    return mean, lat_c, lon_c


def param_index(lat_c, lon_c, registration):
    """Rows and columns of the parameter maps' pixels centred at (lat_c, lon_c)."""
    if registration == "integer":  # (a) the label's corner: centres 69 … −70, 0 … 359
        rows, cols = 69 - lat_c, np.mod(lon_c, 360)
    else:  # (b) the label's bounds: centres 69.5 … −69.5, 0.5 … 359.5
        rows, cols = 69.5 - lat_c, np.mod(lon_c - 0.5, 360)
    return rows, cols


def params_at(params, rows, cols):
    """Parameters at fractional (row, col), bilinear; NaN if any neighbour is."""
    r0 = np.floor(rows).astype(int)
    c0 = np.floor(cols).astype(int)
    fr, fc = rows - r0, cols - c0
    out = {}
    for n, a in params.items():
        def at(r, c):
            ok = (r >= 0) & (r < 140)
            return np.where(ok[None], a[:, np.clip(r, 0, 139), np.mod(c, 360)], np.nan)
        v = ((1 - fr) * (1 - fc) * at(r0, c0) + (1 - fr) * fc * at(r0, c0 + 1) + fr * (1 - fc) * at(r0 + 1, c0)
             + fr * fc * at(r0 + 1, c0 + 1))
        out[n] = v
    return out


# --- witnesses ---------------------------------------------------------------------------------------------------
def witness_a_prime(params):
    """A′ (amendment after witness A): c must follow b by Hapke's (2012) hockey stick, c = 3.29 exp(−17.4 b²) −
    0.908, stated in his convention (c > 0 weights the backward lobe); this fixes the lobe. Chooses nothing else."""
    b, c = params["b"], params["c"]
    ok = np.isfinite(b) & np.isfinite(c)
    d = np.abs(c - (3.29 * np.exp(-17.4 * b * b) - 0.908))
    flipped = np.abs(-c - (3.29 * np.exp(-17.4 * b * b) - 0.908))  # the other lobe's reading, for the record
    per_band = [dict(nm=float(WAC_NM[k]), p99_abs=float(np.percentile(d[k][ok[k]], 99)),
                     median_abs=float(np.median(d[k][ok[k]])), b_median=float(np.median(b[k][ok[k]])),
                     c_median=float(np.median(c[k][ok[k]]))) for k in range(7)]
    p99 = float(np.percentile(d[ok], 99))
    return dict(p99_abs=p99, max_abs=float(d[ok].max()), flipped_p99_abs=float(np.percentile(flipped[ok], 99)),
                pixels=int(ok.sum()), bands=per_band, passed=p99 < 0.01)


def witness_b(params, mdrhap, emp, chosen):
    lobe, ms, reg = chosen.split("/")
    shift = 1 if reg == "integer" else 0
    m1, lat_c, lon_c = to_1deg(mdrhap, shift)
    e1, elat, elon = to_1deg(emp, shift)
    rows, cols = param_index(elat[:, None], elon[None, :], reg)
    ri, ci = np.rint(rows).astype(int), np.rint(cols).astype(int)
    p = {n: a[:, ri, ci % 360] for n, a in params.items()}
    li = np.searchsorted(lat_c, elat)
    pred = m1[:, li, :][:, :, np.searchsorted(lon_c, elon)]
    ratio = hapke(p, *fixed_geometry(30, 0, 30), lobe, ms) / hapke(p, *fixed_geometry(60, 0, 60), lobe, ms)
    pred = pred * ratio
    d = np.log(pred / e1)
    bands = [dict(nm=float(WAC_NM[k]), median_abs=float(np.nanmedian(np.abs(d[k]))),
                  median=float(np.nanmedian(d[k]))) for k in range(7)]
    k415, k689 = 2, 6
    colour_emp = np.log(e1[k415] / e1[k689])
    resid = (d[k415] - d[k689])
    ok = np.isfinite(resid) & np.isfinite(colour_emp)
    fraction = float(np.std(resid[ok] - np.median(resid[ok])) / np.std(colour_emp[ok]))
    passed = all(b["median_abs"] < 0.05 for b in bands) and fraction < 0.25
    return dict(bands=bands, colour_residual_scatter_fraction=fraction, cells=int(ok.sum()), passed=passed)


# --- the disc ----------------------------------------------------------------------------------------------------
class Disc:
    """Sky-plane samples of the disc (sub-observer 0° N 0° E), 8 × 8 per 1′ patch, with each sample's cell."""

    def __init__(self, grid):
        step = PATCH / SUB
        n = int(np.ceil(2 / step))
        k = np.arange(-n // 2, n // 2) + 0.5
        y, z = np.meshgrid(k * step, k * step)  # y east, z north, in Moon radii
        inside = y * y + z * z < 1
        self.y, self.z = y[inside], z[inside]
        self.x = np.sqrt(1 - self.y**2 - self.z**2)  # toward the observer
        self.lat = np.degrees(np.arcsin(self.z))
        self.lon = np.degrees(np.arctan2(self.y, self.x))
        self.patch = (np.floor(self.y / PATCH) * 1000 + np.floor(self.z / PATCH)).astype(int)
        li = np.searchsorted(grid["lat_edges"], self.lat, side="right") - 1
        ci = np.searchsorted(grid["lon_edges"], self.lon, side="right") - 1
        self.cell = (np.clip(li, 0, len(grid["lat_edges"]) - 2), np.clip(ci, 0, len(grid["lon_edges"]) - 2))
        self.covered = (np.abs(self.lat) <= 70.0)


def surface(disc, grid, params, reg, variant):
    """Per sample: the MDRHAP I/F (7 bands) and the parameters at its 0.5° cell (bilinear on the chosen grid)."""
    lat_c = 0.5 * (grid["lat_edges"][:-1] + grid["lat_edges"][1:])
    lon_c = 0.5 * (grid["lon_edges"][:-1] + grid["lon_edges"][1:])
    rows, cols = param_index(lat_c[:, None], lon_c[None, :], reg)
    pc = params_at(params, np.broadcast_to(rows, (len(lat_c), len(lon_c))), np.broadcast_to(cols, (len(lat_c), len(lon_c))))
    li, ci = disc.cell
    iof = np.where(grid["valid"] >= 0.5 * grid["pixels"], grid["mean"], np.nan)[:, li, ci]  # (7, N)
    p = {n: v[:, li, ci] for n, v in pc.items()}
    if variant == "uniform_opposition":
        ok = np.isfinite(iof).all(axis=0) & disc.covered
        for n in ("bs0", "hs"):
            p[n] = np.broadcast_to(np.nanmean(p[n][:, ok], axis=1)[:, None], p[n].shape)
    valid = np.isfinite(iof).all(axis=0) & disc.covered & np.all([np.isfinite(v).all(axis=0) for v in p.values()], axis=0)
    return iof, p, valid


def reflectance(disc, iof, p, s_dir, lobe, ms, variant):
    """ρ (I/F) per sample and band at the geometry: MDRHAP × r_H(geometry) / r_H(60°, 0°, 60°)."""
    o = np.array([1.0, 0.0, 0.0])
    n = np.stack([disc.x, disc.y, disc.z])
    mu, mu0 = o @ n, s_dir @ n
    cos_g = float(o @ s_dir)
    lit = mu0 > 0
    if variant == "no_geometry":
        return np.where(lit, iof, 0.0), lit
    with np.errstate(invalid="ignore", divide="ignore"):
        r = hapke(p, np.clip(mu0, 1e-9, 1), mu, cos_g, lobe, ms)
        r60 = hapke(p, *fixed_geometry(60, 0, 60), lobe, ms)
    return np.where(lit, iof * r / r60, 0.0), lit


def interp_basis(bands_nm):
    """B (len(GRID), nb): linear interpolation between band centres, held beyond the ends."""
    B = np.zeros((len(GRID), len(bands_nm)))
    for k in range(len(bands_nm)):
        e = np.zeros(len(bands_nm))
        e[k] = 1
        B[:, k] = np.interp(GRID, bands_nm, e)
    return B


def uv(spectrum):
    X, Y, Z = (spectrum[:, None] * CMF).sum(axis=0)
    d = X + 15 * Y + 3 * Z
    return np.array([4 * X / d, 9 * Y / d])


def duv(a, b):
    return float(np.hypot(*(uv(a) - uv(b))))


def sun_direction(g_deg, sense):
    """Moon → Sun in the frame (x to the observer, y east, z north); sub-solar longitude +g (waxing) or −g."""
    g = np.radians(g_deg)
    return np.array([np.cos(g), np.sin(g) * (1 if sense == "waxing" else -1), 0.0])


REGIONS = {  # PREREGISTRATION.md, case 2: centre (lat, lon), radius km
    "Mare Tranquillitatis": (8.5, 31.4, 290), "Mare Serenitatis": (28.0, 17.5, 300),
    "Mare Imbrium": (32.8, -15.6, 560), "Mare Crisium": (17.0, 59.1, 270),
    "Oceanus Procellarum": (18.4, -57.4, 600), "Southern highlands": (-40.0, 10.0, 500),
    "Highlands west of Descartes": (-11.0, 10.0, 200),
}


def great_circle(lat1, lon1, lat2, lon2):
    a, b = np.radians(lat1), np.radians(lat2)
    return np.arccos(np.clip(np.sin(a) * np.sin(b) + np.cos(a) * np.cos(b) * np.cos(np.radians(lon1 - lon2)), -1, 1))


class Colour:
    """Turns per-sample reflectance into the modulation m and the colours of sums of samples."""

    def __init__(self, rho, valid, bands_used, g_deg, sun_lon):
        self.idx = [int(np.nonzero(WAC_NM == b)[0][0]) for b in bands_used]
        self.B = interp_basis(np.array(bands_used))  # (nλ, nb)
        ybar = CMF[:, 1] * SOLAR
        self.kappa = (self.B * ybar[:, None]).sum(axis=0) / ybar.sum()  # Y_H = Σ_b ρ_b κ_b
        self.rho = rho[self.idx]  # (nb, N)
        self.valid = valid
        self.Y = self.kappa @ self.rho  # (N,)
        disc_rho = self.rho[:, valid].sum(axis=1)
        self.s_bar = (self.B @ disc_rho) / self.Y[valid].sum()  # (nλ,) the disc's mean shape
        self.rolo = st.lunar_reflectance(GRID, max(g_deg, 1.55), phi_deg=sun_lon)

    def pair(self, weights_by_band=None, mask=None, weights=None):
        """Measured and separable spectra of Σ over mask of (incident ×) light. weights_by_band: (16, N) incident."""
        sel = self.valid & (mask if mask is not None else True)
        w = np.ones(sel.sum()) if weights is None else weights[sel]
        if weights_by_band is None:
            rho_sum = self.B @ (self.rho[:, sel] @ w)  # (nλ,)
            y_sum = np.full(len(GRID), self.Y[sel] @ w)
        else:
            E = weights_by_band[:, sel] * w  # (16, n)
            per_band_rho = self.rho[:, sel] @ E.T  # (nb, 16)
            rho_sum = np.einsum("lb,bl->l", self.B, per_band_rho[:, BAND_OF_NM])
            y_sum = (E @ self.Y[sel])[BAND_OF_NM]
        measured = SOLAR * self.rolo * rho_sum / self.s_bar
        separable = SOLAR * self.rolo * y_sum
        return measured, separable


def patches_stats(disc, colour, lit, valid):
    keys, inv = np.unique(disc.patch, return_inverse=True)
    good = valid & lit
    total = np.bincount(inv, minlength=len(keys))
    ok_count = np.bincount(inv, weights=good.astype(float), minlength=len(keys))
    full = SUB * SUB
    use = ok_count >= 0.9 * full
    out = []
    for j in np.nonzero(use)[0]:
        mask = inv == j
        a, b = colour.pair(mask=mask)
        out.append(duv(a, b))
    out = np.array(out)
    if out.size == 0:
        return dict(patches=0)
    return dict(patches=int(out.size), median=float(np.median(out)), p95=float(np.percentile(out, 95)),
                max=float(out.max()))


def eclipse_incident():
    """E(x)/E_sun on the 16 bands, x = 0…7000 km from the axis: limb.py's direct light plus diffuse.py's scattered
    light (0 beyond 4800 km), both in CLEAR_SKY with diffuse.py's clear-sky sulphate. Witness: diffuse.json's own
    direct light equals this limb.run()'s at its nodes."""
    cache = OUT / "eclipse_incident.npz"
    if cache.exists():
        z = np.load(cache)
        return z["x"], z["E"], float(z["witness"])
    import diffuse as Dif  # the same sulphate (r_eff 0.2 µm) for the direct light as for the scattered

    name, tau_s, r_eff = Dif.CASES[0]
    assert name.startswith("clear") and tau_s == st.CLEAR_SKY["aerosol_strat"]
    E_direct, _ = L.run(tau_s, Dif.aerosol(r_eff)[0])
    d = json.loads((LAB / "eclipse-limb" / "out" / "diffuse.json").read_text(encoding="utf-8"))
    case = d["cases"][name]
    xd = np.array(d["x_km"])
    direct_there = np.array([np.interp(xd, L.X, E_direct[b]) for b in range(16)])
    ref = np.array(case["direct"])
    witness = float(np.nanmax(np.abs(direct_there - ref) / np.maximum(np.abs(ref), 1e-30)))
    diffuse = np.array([np.interp(L.X, xd, np.array(case["diffuse"])[b], right=0.0) for b in range(16)])
    E = E_direct + diffuse
    OUT.mkdir(exist_ok=True)
    np.savez(cache, x=L.X, E=E, witness=witness)
    return L.X, E, witness


def eclipse_case(disc, grid_bits, centre_km, side, lobe, ms, variant, bands_used, x, E):
    iof, p, valid = grid_bits
    g = np.arcsin(centre_km / L.D)
    s_dir = np.array([np.cos(g), (-1 if side == "east" else 1) * np.sin(g), 0.0])  # the axis lies on `side`
    rho, lit = reflectance(disc, iof, p, s_dir, lobe, ms, variant)
    colour = Colour(rho, valid & lit, bands_used, np.degrees(g), float(np.degrees(np.arctan2(s_dir[1], s_dir[0]))))
    # Distance of each surface point from the anti-solar line through the Earth (at D along +x from the Moon).
    P = np.stack([disc.x, disc.y, disc.z]) * R_MOON_KM
    rel = P - np.array([L.D, 0.0, 0.0])[:, None]
    r = np.linalg.norm(np.cross(rel.T, s_dir), axis=1)
    inc = np.array([np.interp(r, x, E[b]) for b in range(16)])  # (16, N)
    a, b = colour.pair(weights_by_band=inc)
    # Samples outside WAC's coverage carry the same light in both (m = 1): their share of the light is reported.
    lost = ~(valid & lit) & (disc.x > 0)
    share_lost = float((inc[:, lost].sum(axis=1) / np.maximum(inc.sum(axis=1), 1e-300)).max())
    return dict(centre_km=centre_km, side=side, g_deg=float(np.degrees(g)), duv=duv(a, b),
                r_km=[float(r.min()), float(r.max())], uncovered_light_share=share_lost)


def run_variant(variant, disc, grid, params, chosen, x, E):
    lobe, ms, reg = chosen.split("/")
    bands_used = WAC_NM[2:] if variant == "no_360" else WAC_NM[1:]
    iof, p, valid = surface(disc, grid, params, reg, variant)
    out = dict(case1={}, case2={}, case3=[])
    for g in (5, 30, 60, 90, 120):
        for sense in ("waxing", "waning") if g != 5 else ("waxing",):
            s_dir = sun_direction(g, sense)
            rho, lit = reflectance(disc, iof, p, s_dir, lobe, ms, variant)
            colour = Colour(rho, valid & lit, bands_used, g, g if sense == "waxing" else -g)
            key = f"g{g} {sense}"
            out["case1"][key] = patches_stats(disc, colour, lit, valid)
            if g in (5, 30, 90):
                regions = {}
                for name, (la, lo, rad) in REGIONS.items():
                    inside = great_circle(disc.lat, disc.lon, la, lo) * R_MOON_KM < rad
                    usable = inside & valid & lit
                    if inside.sum() == 0 or usable.sum() < 0.9 * inside.sum():
                        continue
                    a, b = colour.pair(mask=inside)
                    regions[name] = duv(a, b)
                out["case2"][key] = regions
    grid_bits = (iof, p, valid)
    for c in (600.0, 2800.0, 4600.0):
        for side in ("east", "west"):
            out["case3"].append(eclipse_case(disc, grid_bits, c, side, lobe, ms, variant, bands_used, x, E))
    decisional = ([v["p95"] for v in out["case1"].values() if "p95" in v]
                  + [d for r in out["case2"].values() for d in r.values()] + [c["duv"] for c in out["case3"]])
    out["max_decisional"] = float(max(decisional))
    out["keep_separable"] = bool(out["max_decisional"] < BUDGET)
    return out


def luminance_record(disc, grid, params, chosen):
    """Stellune's luminance pattern (moon.jpg luminance × Lommel–Seeliger) against WAC's Y_H, per patch."""
    from PIL import Image
    lobe, ms, reg = chosen.split("/")
    img = np.asarray(Image.open(LAB.parent / "public" / "textures" / "moon.jpg").convert("RGB"), dtype=np.float64) / 255
    lin = np.where(img <= 0.04045, img / 12.92, ((img + 0.055) / 1.055) ** 2.4)
    Ylro = lin @ np.array([0.2126, 0.7152, 0.0722])
    h, w = Ylro.shape
    u = np.clip(((0.5 + disc.lon / 360) * w).astype(int), 0, w - 1)
    v = np.clip(((0.5 - disc.lat / 180) * h).astype(int), 0, h - 1)
    y_lro = Ylro[v, u]
    iof, p, valid = surface(disc, grid, params, reg, "base")
    out = {}
    for g in (5, 30, 90):
        s_dir = sun_direction(g, "waxing")
        rho, lit = reflectance(disc, iof, p, s_dir, lobe, ms, "base")
        colour = Colour(rho, valid & lit, WAC_NM[1:], g, g)
        mu0, mu = np.stack([disc.x, disc.y, disc.z]).T @ s_dir, disc.x
        stellune = np.where(lit, y_lro * mu0 / np.maximum(mu0 + mu, 1e-12), 0.0)
        good = valid & lit
        keys, inv = np.unique(disc.patch, return_inverse=True)
        cnt = np.bincount(inv, weights=good.astype(float), minlength=len(keys))
        a = np.bincount(inv, weights=np.where(good, stellune, 0), minlength=len(keys))
        b = np.bincount(inv, weights=np.where(good, colour.Y, 0), minlength=len(keys))
        use = cnt >= 0.9 * SUB * SUB
        dm = -2.5 * np.log10((a[use] / a[use].sum()) / (b[use] / b[use].sum()))
        out[f"g{g} waxing"] = dict(patches=int(use.sum()), rms_dm=float(np.sqrt(np.mean(dm**2))),
                                   p95_abs_dm=float(np.percentile(np.abs(dm), 95)))
    return out


MULTIPLE_SCATTERING = ("iso1981", "iso2002", "aniso2002")  # a variant since the amendment after witness A
VARIANTS = ("base", "uniform_opposition", "no_360", "no_geometry")


def save(result):
    OUT.mkdir(exist_ok=True)
    (OUT / "spatial.json").write_text(json.dumps(result, indent=1), encoding="utf-8")


def main():
    t0 = time.time()
    params = load_params()  # A′'s first half: the fixed values as stored (asserted there)
    mdrhap, emp = load_grid("mdrhap"), load_grid("emp")
    result = dict(amendment="c8deec4: A′, half-integer registration, M as a variant; 019d8f8: B kept in the record, transport bracketed")
    wa = witness_a_prime(params)
    result["witness_a_prime"] = wa
    print(f"witness A': hockey stick p99 |dc| {wa['p99_abs']:.2e} ->", "passed" if wa["passed"] else "FAILED", flush=True)
    if not wa["passed"]:
        save(result)
        print("stopped: witness A' failed")
        return
    result["witness_b"] = {ms: witness_b(params, mdrhap, emp, f"back/{ms}/half") for ms in MULTIPLE_SCATTERING}
    for ms, wb in result["witness_b"].items():
        print(f"witness B ({ms}):", "passed" if wb["passed"] else "FAILED",
              " ".join(f"{b['nm']:.0f}:{b['median_abs']:.3f}" for b in wb["bands"]),
              f"colour fraction {wb['colour_residual_scatter_fraction']:.3f}", flush=True)
    # After witness B (019d8f8): B is kept in the record and no longer gates; the transport is bracketed.
    x, E, w_inc = eclipse_incident()
    print(f"incident witness: diffuse.json direct vs limb.run max rel {w_inc:.2e}", flush=True)
    disc = Disc(mdrhap)
    result.update(incident_witness_max_rel=w_inc, branches={"hapke ratio": {}, "no ratio": {}})
    runs = [("hapke ratio", f"{ms}/{v}", f"back/{ms}/half", v) for ms in MULTIPLE_SCATTERING
            for v in ("base", "uniform_opposition", "no_360")] + [("no ratio", "no_geometry", "back/iso2002/half", "no_geometry")]
    for branch, key, chosen, variant in runs:
        v = run_variant(variant, disc, mdrhap, params, chosen, x, E)
        result["branches"][branch][key] = v
        print(f"{branch} / {key}: max decisional {v['max_decisional']:.4f} keep={v['keep_separable']}", flush=True)
    verdicts = {v["keep_separable"] for br in result["branches"].values() for v in br.values()}
    result["decision"] = ("keep Y_LRO·ρ_ROLO" if verdicts == {True} else
                          "spatial colour is needed" if verdicts == {False} else "inconclusive")
    result["luminance"] = {ms: luminance_record(disc, mdrhap, params, f"back/{ms}/half") for ms in MULTIPLE_SCATTERING}
    result["seconds"] = time.time() - t0
    save(result)
    print("decision:", result["decision"])


if __name__ == "__main__":
    main()
