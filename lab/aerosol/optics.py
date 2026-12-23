"""Light scattered by a lognormal kind of spheres: extinction, scattering and the phase matrix.

Radii and widths are of the VOLUME distribution, as AERONET gives them: dV/dln r. Lengths in micrometres.
"""

import numpy as np
from sasktran2.mie import LinearizedMie

ANGLES = np.unique(np.concatenate([np.linspace(0, 1, 41), np.linspace(1, 10, 91), np.linspace(10, 180, 341)]))
LOG_STEP = 0.01


def radii(low=0.002, high=60.0):
    n = int(np.ceil(np.log(high / low) / LOG_STEP)) + 1
    return np.exp(np.linspace(np.log(low), np.log(high), n))


def spheres(wavelength_um, index, r, angles=ANGLES):
    """Efficiencies and S1, S2 of single spheres; index = n - ik."""
    x = 2 * np.pi * np.asarray(r) / wavelength_um
    out = LinearizedMie().calculate(x, complex(index.real, -abs(index.imag)), np.cos(np.radians(angles)), False)
    v = out.values
    return x, v.Qext, v.Qsca, v.S1, v.S2


def ensemble(wavelength_um, index, r, volume, angles=ANGLES):
    """Per unit of volume dV/dln r on an even grid of ln r: extinction, scattering (1/um) and P11, P12, P33, P34.

    The mean of P11 over the sphere is 1.
    """
    x, qext, qsca, s1, s2 = spheres(wavelength_um, index, r, angles)
    step = np.log(r[1] / r[0])
    weight = np.asarray(volume) * step
    weight[[0, -1]] *= 0.5
    area = 0.75 * weight / r  # pi r^2 / (4/3 pi r^3) dV
    ext, sca = area @ qext, area @ qsca
    # dC/dOmega = |S|^2 / k^2; number = dV / (4/3 pi r^3)
    number = weight / (4 / 3 * np.pi * r**3)
    k = 2 * np.pi / wavelength_um
    a, b = np.abs(s1) ** 2, np.abs(s2) ** 2
    cross = s2 * np.conj(s1)
    norm = 4 * np.pi / (k * k * sca)
    p11 = norm * (number @ ((a + b) / 2))
    p12 = norm * (number @ ((b - a) / 2))
    p33 = norm * (number @ cross.real)
    p34 = norm * (number @ cross.imag)
    return ext, sca, np.array([p11, p12, p33, p34])


def lognormal(r, median, width):
    return np.exp(-0.5 * (np.log(r / median) / width) ** 2) / (np.sqrt(2 * np.pi) * width)
