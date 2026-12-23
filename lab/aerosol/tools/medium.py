"""A plausible sky for comparing codes in twilight: air, ozone, fine and coarse particles, a stratospheric layer.

The numbers need only be plausible: both codes are given the same.
"""

import sys
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import optics
import transfer
import walk

COUNT = 600
# Chappuis band, 1e-21 cm2, rounded
OZONE = (np.array([400, 425, 450, 475, 500, 525, 550, 575, 600, 625, 650, 675, 700, 725, 750, 775.0]), np.array([0.01, 0.03, 0.17, 0.45, 1.2, 2.1, 3.3, 4.7, 5.0, 3.9, 2.5, 1.4, 0.87, 0.53, 0.4, 0.28]))
KINDS = {"fine": (1.45 - 0.01j, 0.18, 0.45, 0.20, 2000), "coarse": (1.53 - 0.003j, 2.2, 0.6, 0.10, 2000), "high": (1.44 - 0j, 0.25, 0.5, 0.006, None)}


def edges(km):
    """Heights, m: steps of km below 4 km, where the particles are, then twice, 4, 8 and 16 times as much up to 12, 30, 60 and 100 km."""
    parts = [np.arange(lo, hi, km * n) for lo, hi, n in ((0, 4, 1), (4, 12, 2), (12, 30, 4), (30, 60, 8), (60, 100, 16))]
    return np.unique(np.r_[(*parts, 100.0)]) * 1000


def medium(wavelength_nm, z):
    """On the levels z: scattering [kinds, levels] and absorption [levels], 1/m; greek [kinds, 4, moments]; six curves of each kind."""
    um = wavelength_nm / 1000
    share = lambda f: f / np.trapezoid(f, z)
    sca = [0.0088 * um ** -(3.94 + 0.075 * um + 0.09 / um) * share(np.exp(-z / 7600))]
    absorption = 300 * 2.687e16 * np.interp(wavelength_nm, *OZONE) * 1e-21 * share(np.exp(-0.5 * ((z - 22000) / 5000) ** 2))
    greek, tables = [transfer.rayleigh(0.0279, COUNT)], [walk.rayleigh(0.0279)]
    r = optics.radii(0.01, 20)[::2]
    for m, median, width, depth, height in KINDS.values():
        v = optics.lognormal(r, median, width)
        at550 = optics.ensemble(0.55, m, r, v)[0]
        e, s, p = optics.ensemble(um, m, r, v)
        tau = depth * e / at550
        shape = share(np.exp(-z / height) if height else np.exp(-0.5 * ((z - 20000) / 3000) ** 2))
        sca.append(tau * s / e * shape)
        absorption = absorption + tau * (1 - s / e) * shape
        greek.append(transfer.moments(p, optics.ANGLES, COUNT))
        tables.append(walk.spheres(p, optics.ANGLES))
    return np.array(sca), absorption, np.array(greek), tables


def shells(q):
    """The mean of each shell, for the walks."""
    return 0.5 * (q[..., 1:] + q[..., :-1])


def mixed(sca, absorption, greek):
    """What sasktran2 takes: extinction, albedo of scattering, greek coefficients of the mix."""
    s = sca.sum(0)
    ext = s + absorption
    return ext[:, None], (s / ext)[:, None], (np.einsum("kl,kcm->cml", sca, greek) / s)[..., None]
