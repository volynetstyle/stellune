"""Light of the Earth's limb in the umbra: what eclipse.limb has to add to the solid-Earth shadow (moon.eclipseShadow).

A spherically symmetric clear atmosphere (US76 temperatures, the renderer's CLEAR_SKY aerosol and ozone layers) bends
and dims each ray that grazes the Earth. At the Moon the irradiance at a distance x from the shadow's axis is the
integral of the Sun's radiance over the directions from which light arrives, radiance being conserved along a ray:

    E(x) = ∫∫ L_sun(σ(p, φ, x)) T(p) p dp dφ / D²,   σ D = | q(p) u_φ − x u_0 |,   q = p (1 + D/AU) − D δ(p)

p is the impact parameter of the ray, δ(p) its total bending, T(p) its transmission. Without the atmosphere (δ = 0,
T = 1, p ≥ R) the same integral is the geometric shadow of a spherical Earth, so the two differ only by the air.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/limb.py      (writes lab/eclipse-limb/out/)
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "moon-colour"))
import stellune as st  # noqa: E402  the renderer's band tables and CLEAR_SKY

OUT = HERE / "out"
OUT.mkdir(exist_ok=True)

R = 6371.0  # km, mean radius: both profiles use the same sphere, so the enlargement is the air's alone
D = 384400.0  # km, Earth–Moon
AU = 149597870.7
SUN_RADIUS = 695700.0
S_ANG = np.arcsin(SUN_RADIUS / AU)  # rad, the Sun's angular radius from the Earth
RS = D * S_ANG  # the Sun's radius projected to the Moon's distance, km
DP = 0.5  # km, the step of the direct rays
U_LIMB = 0.6  # grey linear limb darkening (the renderer's is per band; the shadow's edge barely depends on it)
BANDS = st.BAND_CENTRE_NM
NB = len(BANDS)
K_B = 1.380649e-23
DOBSON = 2.6867e20  # molecules m^-2

# ---- the atmosphere -----------------------------------------------------------------------------------------
H = np.linspace(0.0, 120.0, 24001)  # km


TROPOPAUSE_SMOOTH_KM = 0.0  # checks.py: a running mean of T over this width tests the fold at 11 km


def us76_number_density(h):
    """US Standard Atmosphere 1976 to 86 km, hydrostatic in geometric height; exponential above. m^-3."""
    base = [0, 11, 20, 32, 47, 51, 71, 84.852]
    lapse = [-6.5, 0.0, 1.0, 2.8, 0.0, -2.8, -2.0]
    t = np.empty_like(h)
    for i in range(len(lapse)):
        m = h >= base[i]
        t0 = 288.15 + sum(lapse[j] * (base[j + 1] - base[j]) for j in range(i))
        t[m] = t0 + lapse[i] * (h[m] - base[i])
    t[h > 84.852] = 186.87
    if TROPOPAUSE_SMOOTH_KM > 0:
        w = int(TROPOPAUSE_SMOOTH_KM / (h[1] - h[0])) | 1
        t = np.convolve(np.pad(t, w // 2, mode='edge'), np.ones(w) / w, mode='valid')
    g = 9.80665 * (R / (R + h)) ** 2
    dlnp = -g * 0.0289644 / (8.314462618 * t) * 1000.0  # per km
    lnp = np.log(101325.0) + np.concatenate([[0.0], np.cumsum(0.5 * (dlnp[1:] + dlnp[:-1]) * np.diff(h))])
    return np.exp(lnp) / (K_B * t), t


N_AIR, T_AIR = us76_number_density(H)
N_STD = 101325.0 / (K_B * 288.15)


def refractivity(nm):
    """Edlén (1966), standard dry air at 15 °C and 101 325 Pa."""
    s2 = (1000.0 / nm) ** 2
    return 1e-8 * (8342.54 + 2406147.0 / (130.0 - s2) + 15998.0 / (38.9 - s2))


def layers(strat_tau=None):
    """Extinction at 550 nm per km of each aerosol layer, and the ozone number density, on H (renderer's shapes)."""
    s = st.CLEAR_SKY
    bl = np.exp(-H / s["aerosol_h_km"])
    bl *= s["aerosol_bl"] / np.trapezoid(bl, H)
    ft = np.where((H >= 2) & (H <= 12), np.exp(-H / 8.0), 0.0)
    ft *= s["aerosol_ft"] / np.trapezoid(ft, H)
    sa = np.exp(-0.5 * ((H - 20.0) / 4.0) ** 2)
    sa *= (s["aerosol_strat"] if strat_tau is None else strat_tau) / np.trapezoid(sa, H)
    oz = np.exp(-(((H - 22.0) / np.where(H < 22, 7.0, 9.0)) ** 2))
    oz *= s["ozone"] * DOBSON / (np.trapezoid(oz, H) * 1000.0)  # m^-3
    return bl + ft, sa, oz


# ---- rays past the limb -----------------------------------------------------------------------------------------
H0 = np.linspace(0.0, 100.0, 2001)  # closest approach, km
TT = np.linspace(0.0, np.sqrt(125.0), 2500)  # r = r0 + t², up to 125 km above the closest approach


def clear_atmosphere(strat_tau=None):
    """The renderer's clear sky on H, as rays() takes an atmosphere: number densities in m^-3, extinction per km.

    "strat" holds any number of stratospheric components (one here), each paired with a row of optics["strat"].
    """
    trop550, strat550, ozone = layers(strat_tau)
    return {"n_air": N_AIR, "ozone": ozone, "trop550": trop550, "strat": strat550[None, :], "surface_km": 0.0}


def band_optics(strat_spectrum=None):
    """The renderer's bands: Edlén refractivity at their centres, band-mean cross-sections, aerosol spectra."""
    tilt = (BANDS / 550.0) ** -st.CLEAR_SKY["angstrom"]
    return {"nm": BANDS, "sigma_r": st.RAYLEIGH_CROSS_SECTION, "sigma_o3": st.OZONE_CROSS_SECTION, "trop": tilt,
            "strat": (tilt if strat_spectrum is None else np.asarray(strat_spectrum))[None, :]}


def rays(strat_tau=None, strat_spectrum=None, atm=None, optics=None):
    """Impact parameter p, bending δ and optical depth τ (per wavelength) of rays by their closest approach.

    By default the renderer's clear sky in its bands. strat_spectrum: the stratospheric layer's extinction per band
    over its extinction at 550 nm (diffuse.py's Mie); by default it follows the renderer's Ångström exponent like
    the rest of the aerosol. atm and optics (clear_atmosphere, band_optics) replace both, e.g. with measured profiles
    at other wavelengths. Rays whose closest approach lies below atm["surface_km"] hit the ground: τ = inf.
    """
    atm = clear_atmosphere(strat_tau) if atm is None else atm
    optics = band_optics(strat_spectrum) if optics is None else optics
    n_air = atm["n_air"]
    r0 = (R + H0)[:, None]
    r = r0 + TT[None, :] ** 2
    h = np.minimum(r - R, H[-1])
    n_rel = np.interp(h, H, n_air) / N_STD
    dn_rel = np.interp(h, H, np.gradient(n_air, H)) / N_STD  # per km
    nw = len(optics["nm"])
    out = {"p": np.empty((nw, len(H0))), "delta": np.empty((nw, len(H0))), "tau": np.empty((nw, len(H0)))}
    for b, nm in enumerate(optics["nm"]):
        k = refractivity(nm)
        n = 1.0 + k * n_rel
        p = (1.0 + k * n_rel[:, :1]) * r0
        with np.errstate(divide="ignore", invalid="ignore"):
            inv = 2.0 * TT[None, :] / np.sqrt(np.maximum(n * n * r * r - p * p, 0.0))  # dr = 2 t dt
        inv[:, 0] = 2.0 * inv[:, 1] - inv[:, 2]  # the 0/0 at the closest approach: the limit, as in diffuse.py paths()
        # δ = −2 p ∫ n′ / (n √(n² r² − p²)) dr ;  ds = n r dr / √(n² r² − p²), twice over the path
        delta = -2.0 * p[:, 0] * np.trapezoid(k * dn_rel / n * inv, TT, axis=1)
        ds = n * r * inv
        # the extinction per km on H, then along the rays: interpolation is linear, so summing first is the same
        ext = (optics["sigma_r"][b] * n_air + optics["sigma_o3"][b] * atm["ozone"]) * 1000.0
        ext = ext + atm["trop550"] * optics["trop"][b] + optics["strat"][:, b] @ atm["strat"]
        ext = np.interp(h, H, ext)
        out["p"][b], out["delta"][b] = p[:, 0], delta
        out["tau"][b] = 2.0 * np.trapezoid(ext * ds, TT, axis=1)
    out["tau"][:, H0 < atm["surface_km"]] = np.inf
    return out


# ---- the irradiance across the shadow -------------------------------------------------------------------------
X = np.arange(0.0, 7001.0, 10.0)  # km from the axis, at the Moon
GL_X, GL_W = np.polynomial.legendre.leggauss(24)
# ∫ L dΩ over the Sun seen from the Moon, L(centre) = 1: its radius is R_sun / (AU + D), not the Earth's S_ANG.
NORM = np.pi * (S_ANG / (1.0 + D / AU)) ** 2 * (1.0 - U_LIMB / 3.0)


def ring(q, x):
    """∫ L dφ over the azimuths where the ray from impact q reaches x from a point of the Sun (L(centre) = 1)."""
    q = np.abs(q)[:, None]
    with np.errstate(divide="ignore", invalid="ignore"):
        c = (q * q + x * x - RS * RS) / (2.0 * q * max(x, 1e-9))
    a = np.arccos(np.clip(np.nan_to_num(c, nan=-2.0), -1.0, 1.0))  # half-width of the arc
    if x == 0:
        a = np.where(q < RS, np.pi, 0.0)
    v = 0.5 * (GL_X + 1.0)
    phi = a * 0.5 * (1.0 - np.cos(np.pi * v))[None, :]
    w = a * 0.5 * np.pi * np.sin(np.pi * v)[None, :] * 0.5 * GL_W[None, :]
    rho2 = np.clip((q * q + x * x - 2.0 * q * x * np.cos(phi)) / (RS * RS), 0.0, 1.0)
    L = 1.0 - U_LIMB * (1.0 - np.sqrt(1.0 - rho2))
    return 2.0 * np.sum(L * w, axis=1)


def irradiance(p, delta, trans):
    """E(x) / E_full from rays at impact parameters p (sorted), bending δ and transmission T."""
    q = p * (1.0 + D / AU) - D * delta
    dp = np.gradient(p)
    return np.array([np.sum(trans * p * dp * ring(q, x)) for x in X]) / (D * D * NORM)


def direct(lo, hi):
    """Unbent, untouched rays with impact parameters lo…hi: the same for every band (grey limb darkening)."""
    p = np.arange(lo, hi, DP)
    return irradiance(p, np.zeros_like(p), np.ones_like(p))


def run(strat_tau=None, strat_spectrum=None):
    r = rays(strat_tau, strat_spectrum)
    above = direct(R + 100.0, R + 9000.0)
    E = np.empty((NB, len(X)))
    for b in range(NB):
        E[b] = above + irradiance(r["p"][b], r["delta"][b], np.exp(-r["tau"][b]))
    return E, r


def luminous(E):
    w = st.SOLAR_IRRADIANCE * st.CIE_Y
    return (w[:, None] * E).sum(0) / w.sum()


def crossing(x, y, level):
    """First x where y rises through level."""
    i = np.argmax(y >= level)
    return float(np.interp(level, y[i - 1:i + 1], x[i - 1:i + 1])) if i > 0 else float("nan")


def uv(E_band):
    xyz = np.array([(st.SOLAR_IRRADIANCE * E_band * c).sum() for c in (st.CIE_X, st.CIE_Y, st.CIE_Z)])
    d = xyz[0] + 15 * xyz[1] + 3 * xyz[2]
    return 4 * xyz[0] / d, 9 * xyz[1] / d


def main():
    geo = direct(R, R + 9000.0)  # the solid Earth's shadow, the same quadrature
    umbra = R - D * (S_ANG - np.arcsin(R / AU))  # its edge, km at the Moon
    results = {"umbra_geometric_km": umbra, "cases": {}}
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.semilogy(X, np.maximum(geo, 1e-12), color="0.35", lw=2, label="solid Earth (moon.eclipseShadow)")
    for name, tau in [("clear, stratosphere 0.006 (CLEAR_SKY)", None), ("stratosphere 0.03", 0.03),
                      ("stratosphere 0.1 (volcanic)", 0.1)]:
        E, r = run(tau)
        Y = luminous(E)
        case = {"stratospheric_tau": tau if tau is not None else st.CLEAR_SKY["aerosol_strat"]}
        # Where the shadow's edge goes: the same level of light crossed with and without the air.
        case["enlargement"] = {}
        for level in (0.01, 0.03, 0.1, 0.3):
            dx = crossing(X, Y, level) - crossing(X, geo, level)
            case["enlargement"][str(level)] = {"km": dx, "of_R": dx / R}
        g = np.gradient(np.log(np.maximum(Y, 1e-15)), X)
        win = (X > umbra - 600) & (X < umbra + 600)
        edge = float(X[win][np.argmax(g[win])])
        case["steepest_log_edge_km"] = edge
        case["steepest_minus_umbra_of_R"] = (edge - umbra) / R
        for at in (0.0, 0.5 * umbra, 0.9 * umbra):
            i = int(np.argmin(np.abs(X - at)))
            case[f"umbra_{at / umbra:.1f}"] = {
                "delta_mag_Y": float(-2.5 * np.log10(Y[i])),
                "red_over_blue": float(E[14, i] / E[1, i]),
                "uv": [float(v) for v in uv(E[:, i])],
            }
        case["bending_deg_at_0km_550"] = float(np.degrees(r["delta"][7, 0]))
        case["transmission_550_by_height"] = {f"{h:.0f}": float(np.exp(-r["tau"][7, int(h / 0.05)]))
                                               for h in (0, 5, 10, 15, 20, 30)}
        results["cases"][name] = case
        ax.semilogy(X, np.maximum(Y, 1e-12), lw=1.4, label=name)
    ax.axvline(umbra, color="0.6", ls=":", lw=1)
    ax.set_xlabel("distance from the shadow's axis at the Moon (km)")
    ax.set_ylabel("E / E_full (CIE Y)")
    ax.set_ylim(1e-7, 1.5)
    ax.set_xlim(0, 7000)
    ax.legend(loc="lower right", fontsize=8, frameon=False)
    ax.set_title("Moon in the Earth's shadow: solid Earth and clear limb")
    fig.tight_layout()
    fig.savefig(OUT / "profile.png", dpi=130)
    (OUT / "results.json").write_text(json.dumps(results, indent=2), newline="\n")


if __name__ == "__main__":
    main()
