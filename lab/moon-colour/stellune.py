"""The renderer's own constants, read from its sources so the lab never forks them.

Production never imports anything from lab/; the lab only reads src/ and tools/data/.
"""
import hashlib
import re
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
NUMBER = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"


def ts_array(path: str, name: str) -> np.ndarray:
    text = (ROOT / path).read_text(encoding="utf-8")
    m = re.search(rf"export const {name}\b[^=]*=\s*\[(.*?)\];", text, re.S)
    if not m:
        raise KeyError(f"{name} not found in {path}")
    return np.array([float(x) for x in re.findall(NUMBER, m.group(1))])


def ts_number(path: str, name: str) -> float:
    text = (ROOT / path).read_text(encoding="utf-8")
    m = re.search(rf"export const {name}\b[^=]*=\s*({NUMBER})", text)
    if not m:
        raise KeyError(f"{name} not found in {path}")
    return float(m.group(1))


SPECTRAL = "src/physics/spectralData.ts"
BAND_CENTRE_NM = ts_array(SPECTRAL, "BAND_CENTRE_NM")
BAND_WIDTH_NM = ts_number(SPECTRAL, "BAND_WIDTH_NM")
SOLAR_IRRADIANCE = ts_array(SPECTRAL, "SOLAR_IRRADIANCE")  # W m^-2 nm^-1 at 1 AU, band means
OZONE_CROSS_SECTION = ts_array(SPECTRAL, "OZONE_CROSS_SECTION")  # m^2, Bremen 233 K, band means
RAYLEIGH_CROSS_SECTION = ts_array(SPECTRAL, "RAYLEIGH_CROSS_SECTION")  # m^2, band means
CIE_X = ts_array(SPECTRAL, "CIE_X")
CIE_Y = ts_array(SPECTRAL, "CIE_Y")
CIE_Z = ts_array(SPECTRAL, "CIE_Z")
assert len(BAND_CENTRE_NM) == 16 == len(SOLAR_IRRADIANCE) == len(CIE_Y)

# CLEAR_SKY in src/physics/atmosphere.ts (copied by value: it is an object literal, checked below).
CLEAR_SKY = dict(aerosol_bl=0.08, aerosol_h_km=1.2, aerosol_ft=0.013, aerosol_strat=0.006, angstrom=1.3, ozone=320.0)
_atm = (ROOT / "src/physics/atmosphere.ts").read_text(encoding="utf-8")
for key, ts in [("aerosol_bl", "aerosolDepth: 0.08"), ("aerosol_h_km", "aerosolScaleHeightKm: 1.2"),
                ("aerosol_strat", "stratosphericDepth: 0.006"), ("angstrom", "angstrom: 1.3"), ("ozone", "ozone: 320")]:
    if ts not in _atm:
        raise AssertionError(f"CLEAR_SKY changed in atmosphere.ts: {ts} not found; update stellune.py")

# CIE 1931 2° observer, 1 nm, the same file and checksum as tools/build-spectral.mts.
_CIE_PATH = ROOT / "tools/data/CIE_xyz_1931_2deg.csv"
_CIE_SHA = "fa663e3535a7e0763a745993a1f0a192eb0275ac46ad2d1befd7626841e713c1"
_bytes = _CIE_PATH.read_bytes()
if hashlib.sha256(_bytes).hexdigest() != _CIE_SHA:
    raise AssertionError("CIE checksum mismatch")
_cie = np.array([[float(v) for v in line.split(",")] for line in _bytes.decode("ascii").splitlines() if line.strip()])


def rolo_bands():
    """ROLO model 311g filters (Kieffer & Stone 2005, table 4) as moon.ts holds them, with its SI scale."""
    text = (ROOT / "src/physics/moon.ts").read_text(encoding="utf-8")
    block = re.search(r"const BANDS = \[(.*?)\] as const;", text, re.S).group(1)
    rows = [[float(x) for x in re.findall(NUMBER, r)] for r in re.findall(r"\[([^\[\]]*)\]", block)]
    scale = float(re.search(rf"const SI_SCALE = ({NUMBER})", text).group(1))
    return np.array(rows), scale


ROLO, SI_SCALE = rolo_bands()
assert ROLO.shape == (18, 11)


def cie_on(grid_nm: np.ndarray) -> np.ndarray:
    """x̄ ȳ z̄ on an integer-nm grid inside 380–780, shape (n, 3)."""
    idx = {int(w): i for i, w in enumerate(_cie[:, 0])}
    return np.array([_cie[idx[int(w)], 1:4] for w in grid_nm])


def rayleigh_cross_section(nm: np.ndarray) -> np.ndarray:
    """Bodhaine et al. (1999), the same formula as tools/build-spectral.mts (m^2 per molecule)."""
    n_std = 2.546899e25
    s2 = (1000.0 / nm) ** 2
    r = 1e-8 * (1 + 0.54 * (0.00036 - 0.0003)) * (8060.51 + 2480990 / (132.274 - s2) + 17455.7 / (39.32957 - s2))
    n2m1 = r * (2 + r)
    king_n2 = 1.034 + 3.17e-4 * s2
    king_o2 = 1.096 + 1.385e-3 * s2 + 1.448e-4 * s2 * s2
    king = (0.78084 * king_n2 + 0.20946 * king_o2 + 0.00934 + 0.00036 * 1.15) / (0.78084 + 0.20946 + 0.00934 + 0.00036)
    return (24 * np.pi**3) / ((nm * 1e-9) ** 4 * n_std**2) * (n2m1 / (3 + n2m1)) ** 2 * king


def lunar_reflectance(grid_nm: np.ndarray, g_deg: float, phi_deg: float = 0.0,
                      theta_lib: float = 0.0, phi_lib: float = 0.0) -> np.ndarray:
    """ROLO disk-equivalent reflectance, linear between filters as moon.ts integrates it. Colour only matters here,
    so the achromatic hold outside 1.55–97° is left out (the lab stays inside ROLO's range)."""
    g = np.radians(np.clip(g_deg, 1.55, 97.0))
    phi = np.radians(phi_deg)
    p1, p2, p3 = np.exp(-g_deg / 4.06054), np.exp(-g_deg / 12.8802), np.cos((g_deg + 30.5858) / 16.7498)
    lib = (0.00034115 + 0.00095906 * phi) * theta_lib + (-0.0013425 + 0.00066229 * phi) * phi_lib
    lam, a0, a1, a2, a3, b1, b2, b3, d1, d2, d3 = ROLO.T
    ln = (a0 + g * (a1 + g * (a2 + g * a3)) + phi * (b1 + phi * phi * (b2 + phi * phi * b3)) + lib
          + d1 * p1 + d2 * p2 + d3 * p3)
    return SI_SCALE * np.interp(grid_nm, lam, np.exp(ln))
