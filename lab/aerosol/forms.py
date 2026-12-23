"""The forms of section 3: numbers of a day from three depths, and the light scattered by it.

A vector of constants is ordered as NAMES. Radii and widths are of the volume distribution, micrometres.
"""

import functools

import numpy as np
import optics
import spheroids
import transfer
import truth

DEPTHS = (440, 675, 870)
NAMES = ("fine radius", "fine width", "fine n", "fine k", "coarse radius", "coarse width", "coarse n", "coarse k 440", "coarse k 675", "spheroids", "height km")
LOW = np.array([0.08, 0.25, 1.33, 0.0005, 0.8, 0.35, 1.33, 0.0005, 0.0005, 0.0, 0.5])
HIGH = np.array([0.45, 0.90, 1.60, 0.5, 6.0, 1.10, 1.60, 0.5, 0.5, 1.0, 5.0])
LOG = np.array([1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1], bool)
MIX = (-4.0, 4.0)  # A1: ln of the coarse volume over the fine
SLOPE = (-5.0, 5.0)  # A1alpha: its change with the exponent


def inside(c):
    return np.clip(c, LOW, HIGH)


def coarse_k(c, nm):
    """Imaginary index of the coarse kind: straight in ln-ln between 440 and 675 nm, the same beyond."""
    return np.exp(np.interp(np.log(nm), np.log([440, 675]), np.log([c[7], c[8]])))


class Kinds:
    """Per unit volume at each wavelength: extinction, scattering, greek coefficients [4, moments] of the two kinds."""

    def __init__(self, table, moments=1200):
        self.table, self.moments = table, moments
        self.one = functools.lru_cache(512)(self._one)

    def _one(self, nm, radius, width, n, k, share):
        v = optics.lognormal(truth.FINE, radius, width)
        index = complex(n, -k)
        e, s, p = optics.ensemble(nm / 1000, index, truth.FINE, v.copy(), spheroids.ANGLES)
        greek = lambda q: transfer.moments(q, spheroids.ANGLES, self.moments)
        if share == 0:
            return e, s, greek(p)
        e2, s2, m = self.table(nm / 1000, index, truth.FINE, v)
        ext, sca = (1 - share) * e + share * e2, (1 - share) * s + share * s2
        return ext, sca, greek(((1 - share) * s * p + share * m[[0, 1, 3, 4]]) / sca)

    def fine(self, c, nm, k=None):
        return self.one(float(nm), *map(float, (c[0], c[1], c[2], c[3] if k is None else k)), 0.0)

    def coarse(self, c, nm):
        return self.one(float(nm), *map(float, (c[4], c[5], c[6], coarse_k(c, nm), c[9])))


def exponent(tau):
    """Least squares of ln(depth) on ln(wavelength): ln depth at 550 nm and the exponent."""
    x = np.log(np.array(DEPTHS) / 550)
    y = np.log(np.maximum(tau, 1e-4))
    slope, at = np.polyfit(x, y, 1)
    return at, -slope


def two_depths(kinds, c, tau, k=None):
    """Volumes of the two kinds from three depths, neither below zero. All three have the same error."""
    a = np.array([kinds.fine(c, b, k)[0] for b in DEPTHS])
    b = np.array([kinds.coarse(c, w)[0] for w in DEPTHS])
    tau = np.asarray(tau, float)
    q = np.array([[a @ a, a @ b], [a @ b, b @ b]])
    x = np.linalg.solve(q, [a @ tau, b @ tau])
    if x[0] < 0:
        return 0.0, max(b @ tau / (b @ b), 0.0)
    if x[1] < 0:
        return max(a @ tau / (a @ a), 0.0), 0.0
    return tuple(x)


def mixture(kinds, c, nm, fine, coarse, k=None):
    """Depth, albedo of scattering, greek coefficients of so much volume of each kind."""
    e1, s1, p1 = kinds.fine(c, nm, k)
    e2, s2, p2 = kinds.coarse(c, nm)
    ext, sca = fine * e1 + coarse * e2, fine * s1 + coarse * s2
    return ext, sca / ext, (fine * s1 * p1 + coarse * s2 * p2) / sca


def a1(kinds, c, tau, nm):
    """c: the 11 constants, ln of the mixture; and for A1alpha the slope with the exponent."""
    at, alpha = exponent(tau)
    ratio = np.exp(c[11] + (c[12] * (alpha - 1) if len(c) > 12 else 0))
    _, albedo, p = mixture(kinds, c, nm, 1.0, ratio)
    return np.exp(at - alpha * np.log(nm / 550)), albedo, p


def a2(kinds, c, tau, nm):
    f, g = two_depths(kinds, c, tau)
    if f + g <= 0:
        f = 1e-9
    return mixture(kinds, c, nm, f, g)


@functools.lru_cache(4)
def _plain(p, moments):
    p = np.array(p)
    return transfer.moments(np.array([p, 0 * p, p, 0 * p]), spheroids.ANGLES, moments)


def a0(kinds, c, tau, nm):
    """Stellune's of today: exponent 1.3, albedo 0.93, Cornette-Shanks with g = 0.72; no polarisation."""
    at, _ = exponent(tau)
    g, m = 0.72, np.cos(np.radians(spheroids.ANGLES))
    p = 1.5 * (1 - g * g) / (2 + g * g) * (1 + m * m) / (1 + g * g - 2 * g * m) ** 1.5
    return np.exp(at) * (nm / 550) ** -1.3, 0.93, _plain(tuple(p), kinds.moments)


A0_HEIGHT = 1200.0
