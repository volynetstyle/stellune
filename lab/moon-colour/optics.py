"""Direct moonlight through a clear atmosphere, on a 1 nm grid, and its CIE 1976 u'v' at the eye.

What the renderer already has (Rayleigh, Chappuis ozone, aerosol with one Ångström exponent) is taken from
stellune.py. What it lacks is added here, each from a cited source:
  - water vapour and the O2 A/B bands: Bird & Riordan (1984), NREL TR-2436, SPCTRL2 coefficients as pvlib holds
    them, with the report's band transmittance formulas (eqs 2-8, 2-11). Coarse (single points per band): an upper
    bound on band width for O2-B, good to some tens of per cent elsewhere;
  - NO2: Vandaele et al. (1996), 294 K, MPI-Mainz UV/VIS Spectral Atlas.
Airmasses come from a straight chord through each constituent's profile in a spherical shell, at the apparent
elevation, as src/physics/airpath.ts does (no ray bending).
"""
from dataclasses import dataclass, replace
from functools import lru_cache
from importlib import import_module
from pathlib import Path

import numpy as np

import stellune as st

GRID = np.arange(380, 781, 1.0)  # nm
DATA = Path(__file__).resolve().parent / "data"
DOBSON_M2 = 2.687e20  # molecules m^-2 per DU
G0 = 9.80665
AIR_MOLECULE_KG = 28.9647e-3 / 6.02214076e23
EARTH_R_KM = 6371.0

_band = np.clip(((GRID - 380) // st.BAND_WIDTH_NM).astype(int), 0, 15)
CMF = st.cie_on(GRID)  # (n, 3)
SOLAR = st.SOLAR_IRRADIANCE[_band]  # band-constant, exactly what the renderer integrates
OZONE_SIGMA = st.OZONE_CROSS_SECTION[_band]  # m^2
RAYLEIGH_SIGMA = st.rayleigh_cross_section(GRID)  # m^2


def _band_mean(values: np.ndarray) -> np.ndarray:
    """Trapezoidal mean over each 25 nm interval, as tools/build-spectral.mts does."""
    out = np.empty(16)
    for b in range(16):
        lo = 380 + 25 * b
        m = (GRID >= lo) & (GRID <= lo + 25)
        out[b] = np.trapezoid(values[m], GRID[m]) / 25
    return out


# The port of Bodhaine must reproduce the renderer's band means.
_check = np.max(np.abs(_band_mean(RAYLEIGH_SIGMA) / st.RAYLEIGH_CROSS_SECTION - 1))
assert _check < 2e-3, f"Rayleigh port differs from spectralData.ts by {_check:.2%}"

# Bird & Riordan coefficients (pvlib's copy of SPCTRL2), interpolated linearly between their wavelengths.
_c = import_module("pvlib.spectrum.spectrl2")._SPECTRL2_COEFFS
A_WATER = np.interp(GRID, _c["wavelength"], _c["water_vapor_absorption"])
A_MIXED = np.interp(GRID, _c["wavelength"], _c["mixed_absorption"])


@lru_cache(maxsize=1)
def no2_sigma() -> np.ndarray:
    """1 nm means of the Vandaele (1996) 294 K cross section, m^2; zero past 714 nm."""
    raw = np.loadtxt(DATA / "no2" / "NO2_Vandaele1996_294K.txt")
    lam, sig = raw[:, 0], raw[:, 1] * 1e-4
    out = np.zeros_like(GRID)
    for i, w in enumerate(GRID):
        m = (lam >= w - 0.5) & (lam < w + 0.5)
        if m.any():
            out[i] = sig[m].mean()
    return out


# --- airmass of a profile along a straight chord ------------------------------------------------------------
_S = np.concatenate([np.linspace(0, 50, 5001)[:-1], np.linspace(50, 3000, 2951)])  # km along the ray


def _chord_altitude(elev_deg: float, ground_km: float) -> np.ndarray:
    r = EARTH_R_KM + ground_km
    e = np.radians(elev_deg)
    return np.sqrt(r * r + _S * _S + 2 * r * _S * np.sin(e)) - EARTH_R_KM


PROFILES = {
    # density shapes vs altitude above sea level (km); only the shape matters for the airmass
    "rayleigh": lambda z: np.exp(-z / 8.0),
    "aerosol": None,  # set per state: exp(−(z − ground)/H) above the ground
    "ozone": lambda z: np.exp(-(((z - 22) / np.where(z < 22, 7, 9)) ** 2)),  # atmosphere.ts
    "water": lambda z: np.exp(-z / 2.0),
    "no2": lambda z: np.exp(-z / 1.0),  # polluted boundary layer: the case where NO2 matters
}


@lru_cache(maxsize=4096)
def airmass(kind: str, elev_deg: float, ground_km: float, scale_km: float = 0.0) -> float:
    z = _chord_altitude(elev_deg, ground_km)
    zv = ground_km + _S
    if kind == "aerosol":
        f = lambda h: np.exp(-np.maximum(h - ground_km, 0) / scale_km)
    else:
        f = PROFILES[kind]
    slant = np.trapezoid(f(z), _S)
    vertical = np.trapezoid(f(zv), _S)
    return float(slant / vertical)


# --- state of the column and the transmitted moonlight --------------------------------------------------------
@dataclass(frozen=True)
class Column:
    pressure_pa: float = 101325.0  # at the observer
    ground_km: float = 0.0
    aod550: float = 0.099  # total aerosol optical depth above the observer at 550 nm (CLEAR_SKY: 0.08+0.013+0.006)
    angstrom: float = 1.3
    aerosol_h_km: float = 1.2
    ozone_du: float = 320.0
    water_cm: float = 0.0  # the renderer has none
    no2_du: float = 0.0  # the renderer has none


RENDERER = Column()


def pressure_at(height_m: float) -> float:
    return 101325.0 * (1 - 2.25577e-5 * height_m) ** 5.25588


def renderer_column(ground_km: float) -> Column:
    """What Stellune's CLEAR_SKY puts above an observer at this altitude (its profile starts at sea level)."""
    s = st.CLEAR_SKY
    ft_bottom, ft_top, ft_h = 2.0, 12.0, 8.0
    ft_norm = ft_h * (np.exp(-ft_bottom / ft_h) - np.exp(-ft_top / ft_h))
    lo = max(ground_km, ft_bottom)
    ft_above = s["aerosol_ft"] * max(0.0, ft_h * (np.exp(-lo / ft_h) - np.exp(-ft_top / ft_h))) / ft_norm
    bl = s["aerosol_bl"] * np.exp(-ground_km / s["aerosol_h_km"])
    return Column(pressure_pa=pressure_at(ground_km * 1000), ground_km=ground_km,
                  aod550=bl + ft_above + s["aerosol_strat"], angstrom=s["angstrom"], ozone_du=s["ozone"])


def optical_depths(c: Column) -> dict[str, np.ndarray]:
    column = c.pressure_pa / (AIR_MOLECULE_KG * G0)  # molecules m^-2 above the observer
    return {
        "rayleigh": RAYLEIGH_SIGMA * column,
        "aerosol": c.aod550 * (GRID / 550.0) ** -c.angstrom,
        "ozone": OZONE_SIGMA * c.ozone_du * DOBSON_M2,
        "no2": no2_sigma() * c.no2_du * DOBSON_M2,
    }


def transmission(c: Column, elev_deg: float, parts: bool = False):
    tau = optical_depths(c)
    m = {
        "rayleigh": airmass("rayleigh", elev_deg, c.ground_km),
        "aerosol": airmass("aerosol", elev_deg, c.ground_km, c.aerosol_h_km),
        "ozone": airmass("ozone", elev_deg, c.ground_km),
        "no2": airmass("no2", elev_deg, c.ground_km),
        "water": airmass("water", elev_deg, c.ground_km),
    }
    t = {k: np.exp(-tau[k] * m[k]) for k in tau}
    # Bird & Riordan eq 2-8 (water, relative airmass) and 2-11 (mixed gases, pressure-corrected airmass; 118.3 as in
    # NREL's spectrl2_2.c, which pvlib follows).
    aw = A_WATER * c.water_cm * m["water"]
    t["water"] = np.exp(-0.2385 * aw / (1 + 20.07 * aw) ** 0.45)
    au = A_MIXED * m["rayleigh"] * c.pressure_pa / 101325.0
    t["mixed"] = np.exp(-1.41 * au / (1 + 118.3 * au) ** 0.45)
    total = np.prod(np.array(list(t.values())), axis=0)
    return (total, t) if parts else total


def moon_spectrum(g_deg: float = 7.0, **kw) -> np.ndarray:
    return SOLAR * st.lunar_reflectance(GRID, g_deg, **kw)


def xyz(spectrum: np.ndarray) -> np.ndarray:
    return np.trapezoid(spectrum[:, None] * CMF, GRID, axis=0)


def uv(spectrum: np.ndarray) -> np.ndarray:
    X, Y, Z = xyz(spectrum)
    d = X + 15 * Y + 3 * Z
    return np.array([4 * X / d, 9 * Y / d])


def duv(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.hypot(*(uv(a) - uv(b))))


def magnitudes(a: np.ndarray, b: np.ndarray) -> float:
    """Δm in V-like photopic luminance, b relative to a."""
    return float(-2.5 * np.log10(xyz(b)[1] / xyz(a)[1]))


def moon_through(c: Column, elev_deg: float, g_deg: float = 7.0) -> np.ndarray:
    return moon_spectrum(g_deg) * transmission(c, elev_deg)


# --- the renderer's representation: 16 band means, transmission exp(−band mean τ) ------------------------------
def banded_uv(c: Column, elev_deg: float, g_deg: float = 7.0) -> np.ndarray:
    """The same light as Stellune would carry it: band-mean source × exp(−band-mean τ·m), CIE band weights.
    Water and mixed gases enter as band-mean transmission, the only form their saturating law allows."""
    _, t = transmission(c, elev_deg, parts=True)
    m_r = airmass("rayleigh", elev_deg, c.ground_km)
    tau = optical_depths(c)
    m = {"rayleigh": m_r, "aerosol": airmass("aerosol", elev_deg, c.ground_km, c.aerosol_h_km),
         "ozone": airmass("ozone", elev_deg, c.ground_km), "no2": airmass("no2", elev_deg, c.ground_km)}
    band_tau = sum(_band_mean(tau[k]) * m[k] for k in m)
    trans = np.exp(-band_tau) * _band_mean(t["water"]) * _band_mean(t["mixed"])
    source = st.SOLAR_IRRADIANCE * _band_mean(st.lunar_reflectance(GRID, g_deg))
    s = source * trans
    X, Y, Z = (s * st.CIE_X).sum(), (s * st.CIE_Y).sum(), (s * st.CIE_Z).sum()
    d = X + 15 * Y + 3 * Z
    return np.array([4 * X / d, 9 * Y / d])


with_ = replace
