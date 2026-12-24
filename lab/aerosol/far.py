"""The light of spheroids too large to be solved, and of large ones between the indices that were solved: K2.md, the formula of the tail.
No number in it is fitted to a reference.

Over the mean shadow, at the angle a and the size x, the light is

  outside    all that does not go through. A sphere that light enters and never leaves gives it exactly at any size (the first term of
             Debye's series: diffraction, reflection and the edge between them), and for a body in all turns stands the sphere of its
             mean curvature. Near the Sun the shape of the shadow counts too: there the difference between the spheroids and that sphere
             is taken from the diffraction by the shadow together with what its edge adds to the amplitude. The edge is Fock's; its
             numbers are a sphere's (Nussenzveig and Wiscombe, Phys. Rev. Lett. 45, 1490, 1980) and go along the edge as the curvature
             of the body along the light. Every shape in every turn has its own
  through    the rest: what has gone through. It is a sum over paths inside, none of them below nothing, and each fades as exp(-2 k x l),
             l its length in radii. With size, at the same k x, it goes along a line in x^(-2/3). Straight back it has a peak that
             narrows as 1 / x: every way through the body is also taken backwards, and the two agree there
"""

from functools import lru_cache

import numpy as np
import spheroids
from scipy.optimize import nnls
from scipy.special import j1, jv, spherical_jn, spherical_yn

DEGREES = spheroids.ANGLES
ANGLE = np.radians(DEGREES)
# of a sphere: S(0) / (x^2 / 2) = 1 + EDGE[0] x^(-2/3) - i (m^2 + 1) / sqrt(m^2 - 1) / x + EDGE[1] x^(-4/3)
EDGE = 1.9923861 * np.exp(1j * np.pi / 3), 0.7153537 * np.exp(2j * np.pi / 3)
WIDE = 1.8  # what the edge adds is let go at so many x^(-1/3) radians, the width of Fock's penumbra
SIZES = np.exp(np.linspace(-0.15, 0.15, 41))  # a sphere stands for bodies of many shapes and turns, whose rings do not agree
SPHERE = ((1.0, 1.0),)
PATHS = np.array([0.35, 0.5, 0.7, 1, 1.4, 2, 2.8, 4, 5.7, 8, 16])  # in radii of the sphere of equal volume
ZONES = np.array([20.0, 31, 45, 61, 80, 100, 120, 138, 154, 169])  # degrees: means over them go with size
PEAK = 2.0, 5.0  # x (pi - a) up to which the light is the peak's, and from which it is not
PEAKS = np.arange(0, 5.01, 0.25)
STEP = 0.01
GRID = np.arange(0, 1200, STEP)
WAVE = [np.where(GRID > 0, j1(GRID) / np.maximum(GRID, STEP), 0.5), *(jv(2 * m, GRID) for m in range(4))]


def wave(which, z):
    i = (z / STEP).astype(np.int32)
    f = z / STEP - i
    return WAVE[which][i] * (1 - f) + WAVE[which][i + 1] * f


@lru_cache(None)
def shadow(x, shapes):
    """For spheroids of equal volume in all turns: the mean shadow; the light |D + E + c F|^2 as its parts without c, with it and with
    |c|^2; the extinction, its parts without c and with it. c depends on the index alone. Last, the sphere of their mean curvature."""
    u, w = np.polynomial.legendre.leggauss(1 if shapes == SPHERE else 16)
    turn, wt, phi, wp = (u[:, None] + 1) / 2, w / 2, (u + 1) * np.pi / 4, w / 2  # cos of the axis to the light; the way around it
    psi = np.arange(64) * np.pi / 32
    soft = np.exp(-((ANGLE * x ** (1 / 3) / WIDE) ** 2))
    area, width, ext, light = 0.0, 0.0, 0.0, np.zeros((3, ANGLE.size), complex)
    for ratio, share in np.array(shapes) / [1, np.sum(shapes, 0)[1]]:
        a, c = x * ratio ** (-1 / 3), x * ratio ** (2 / 3)
        b = np.sqrt(c**2 * (1 - turn**2) + (a * turn) ** 2)  # the shadow is an ellipse of the half-axes a and b
        q = np.sqrt((np.cos(psi) / a) ** 2 + (np.sin(psi) / b) ** 2)
        curve, length = np.cbrt(q * (a * c / b) ** 2), a * b * q  # the root of the radius of curvature along the light; the way along the edge
        parts = (EDGE[0] / 2 * curve + EDGE[1] / 2 / curve) * length, length
        waves = [[(2 * (-1) ** m if m else 1) * (p * np.cos(2 * m * psi)).mean(1) for m in range(4)] for p in parts]
        reach, f = np.hypot(a * np.cos(phi), b * np.sin(phi)), np.arctan2(b * np.sin(phi), a * np.cos(phi))
        z = reach[..., None] * np.sin(ANGLE)
        around = [np.cos(2 * m * f)[..., None] * wave(1 + m, z) * soft for m in range(4)]
        edge, rim = (sum(v[:, None, None] * q for v, q in zip(p, around)) for p in waves)
        one = a * b[..., None] * wave(0, z) * (1 + np.cos(ANGLE)) / 2 + edge
        for i, v in enumerate((np.abs(one) ** 2, one.conj() * rim, rim**2)):
            light[i] += 4 * np.pi * share * np.einsum("t,p,tpa->a", wt, wp, v)
        area += share * wt @ (np.pi * a * b[:, 0])
        width += share * wt @ np.sqrt(a**2 * (1 - turn[:, 0] ** 2) + (c * turn[:, 0]) ** 2)
        ext = ext + 4 * np.pi * share * np.array([wt @ (a * b[:, 0] / 2 + waves[0][0].real), wt @ waves[1][0]])
    return area, light, ext, area / np.pi / width


@lru_cache(None)
def angular(orders):
    """pi and tau of Mie's series [order, angle], from the order 1 on."""
    mu, pi = np.cos(ANGLE), np.zeros((orders + 1, ANGLE.size))
    pi[1] = 1
    for q in range(2, orders + 1):
        pi[q] = ((2 * q - 1) * mu * pi[q - 1] - q * pi[q - 2]) / (q - 1)
    q = np.arange(1, orders + 1)[:, None]
    return pi[1:], q * mu * pi[1:] - (q + 1) * pi[:-1]


def ball(x, m):
    """Six elements [element, angle], over the shadow, of spheres about x that light enters and never leaves: Mie's series with the wave
    that runs inwards in place of the standing one."""
    x = (x * SIZES)[:, None]
    orders = int(x.max() + 4.3 * x.max() ** (1 / 3) + 10)
    q = np.arange(orders + 1)
    j = spherical_jn(q, x)
    psi, xi = x * j, x * (j + 1j * spherical_yn(q, x))
    steep = [f[:, :-1] - q[1:] / x * f[:, 1:] for f in (psi, xi)]
    psi, xi, z, inner = psi[:, 1:], xi[:, 1:], m * x[:, 0], np.empty((len(x), orders), complex)
    last = -1j
    for i in range(1, orders + 1):
        last = inner[:, i - 1] = -i / z + 1 / (i / z - last)
    pi, tau = angular(orders)
    w = (2 * q[1:] + 1) / (q[1:] * (q[1:] + 1))
    a, b = (w * (v * inner * psi - steep[0]) / (v * inner * xi - steep[1]) for v in (1 / m, m))
    s1, s2 = a @ pi + b @ tau, a @ tau + b @ pi
    one, two, both = np.abs(s1) ** 2, np.abs(s2) ** 2, 2 * s2 * s1.conj()
    return np.mean(np.array([one + two, two - one, one + two, both.real, both.imag, both.real]) * 2 / x**2, 1)


@lru_cache(None)
def outside(x, n, k, shapes):
    """Mean shadow and extinction over the volume, and six elements over the shadow of all the light that does not go through."""
    m = complex(n, k)
    c = -0.5j * (m**2 + 1) / np.sqrt(m**2 - 1)
    near = lambda light: light[0].real + 2 * (c * light[1]).real + np.abs(c) ** 2 * light[2].real
    area, light, ext, alike = shadow(x, shapes)
    out = ball(alike, m)
    change = near(light) / area - np.mean([near(v[1]) / v[0] for v in (shadow(float(y), SPHERE) for y in alike * SIZES)], 0)
    out *= 1 + change / out[0]
    volume = 4 / 3 * np.pi * x**3
    return area / volume, (ext[0] + (c * ext[1]).real) / volume, out


def fit(columns, values, weights):
    """Shares of the columns [row, column], none below nothing, that make the values best."""
    return nnls(columns * weights[:, None], values * weights)[0]


def crest(x):
    """How much of each direction belongs to the peak straight back at the size x."""
    return np.clip((PEAK[1] - x * (np.pi - ANGLE)) / (PEAK[1] - PEAK[0]), 0, 1)


def through(sizes, m, n, imag, shapes):
    """What goes through, from the light m [imaginary index, size, element, angle] of exact sizes: a function of k and x that gives it
    [element, angle] over the shadow."""
    k, x = np.repeat(imag, len(sizes)), np.tile(sizes, len(imag))
    around = [outside(float(y), float(n), float(v), shapes) for v, y in zip(k, x)]
    area, m = np.array([a for a, _, _ in around]), m.reshape(-1, *m.shape[2:])
    rest, whole = m / area[:, None, None] - [o for _, _, o in around], m[:, 0] / area[:, None]
    middle, top = np.mean(sizes ** (-2 / 3)), np.max(sizes ** (-2 / 3))
    # the peak: directions that go nearer to straight back as the size grows
    at = [np.degrees(np.pi - PEAKS / y) for y in x]
    peak = np.array([[np.interp(a, DEGREES, q) for q in v] for a, v in zip(at, rest)])
    high = np.array([np.interp(a, DEGREES, v) for a, v in zip(at, whole)])
    # over zones: how the light goes with size
    fade = np.exp(-2 * (k * x)[:, None] * PATHS)
    line = x[:, None] ** (-2 / 3) / top
    both = np.hstack([(1 - line) * fade, line * fade])
    zones = [(rest[:, 0], whole, (DEGREES >= lo) & (DEGREES < hi)) for lo, hi in zip(ZONES, ZONES[1:])] + [(peak[:, 0], high, PEAKS <= PEAK[0])]
    lines = np.array([fit(both, r[:, z].mean(1), 1 / w[:, z].mean(1)) for r, w, z in zones])
    knots = np.r_[ZONES[0], (ZONES[1:] + ZONES[:-1]) / 2]

    def growth(k, x):
        """The light at the size x over that at the middle size with the same k x: by direction, and of the peak. Nearer to the Sun than
        20 degrees there is none."""
        e = np.exp(-2 * k * x * PATHS)
        now, then = (lines @ np.r_[(1 - v / top) * e, v / top * e] for v in (x ** (-2 / 3), middle))
        ratio = now / np.maximum(then, 1e-300)
        return np.interp(DEGREES, knots, np.r_[1, ratio[:-1]]), ratio[-1]

    def paths(rest, scale, weights):
        """By direction, all sizes brought to the middle one. Every element is the difference of two intensities."""
        rest, weights = rest / scale[:, None], weights * scale
        one = lambda v: np.array([fit(fade, v[:, a], weights[:, a]) for a in range(v.shape[1])])
        return one(rest[:, 0]), np.array([[one(rest[:, 0] + s * rest[:, e]) for s in (1, -1)] for e in range(1, 6)])

    scale = [growth(*v) for v in zip(k, x)]
    still = paths(rest, np.array([s for s, _ in scale]), np.array([np.maximum(1 - crest(y), 0.05) for y in x]) / whole)
    moving = paths(peak, np.array([[s] for _, s in scale]), 1 / high)

    def light(k, x):
        e = np.exp(-2 * k * x * PATHS)

        def elements(first, pairs):
            i, (more, less) = first @ e, np.moveaxis(pairs @ e, 1, 0)
            return np.array([i, *(i * (more - less) / np.maximum(more + less, 1e-300))])

        by_direction, of_peak = growth(k, x)
        near = crest(x)
        peak = np.array([np.interp(x * (np.pi - ANGLE), PEAKS, q) for q in elements(*moving)])
        return near * peak * of_peak + (1 - near) * elements(*still) * by_direction

    return light


def formula(sizes, m, n, imag, shapes):
    """From the last exact sizes at one real index, their light m [imaginary index, size, element, angle]: a function of k and x that gives
    extinction, scattering and six elements in the units of the table."""
    shapes = tuple(tuple(map(float, s)) for s in shapes)
    more = through(sizes, m, n, imag, shapes)

    def one(k, x):
        area, ext, light = outside(float(x), float(n), float(k), shapes)
        light = area * (light + more(k, x))
        return ext, np.trapezoid(light[0] * np.sin(ANGLE), ANGLE) / 2, light

    return one


def stack(rows):
    """[(extinction, scattering, elements) for every x] for every k, as three arrays."""
    return [np.array([[one[i] for one in row] for row in rows]) for i in range(3)]


def tail(sizes, m, n, imag, larger, shapes):
    """Extinction, scattering and six elements [imaginary index, larger size, ...]."""
    one = formula(sizes, m, n, imag, shapes)
    return stack([[one(k, x) for x in larger] for k in imag])


def finer(sizes, ext, sca, m, n, imag, larger, fine, shapes):
    """The exact sizes at the finer imaginary indices, and the larger ones there: [index, exact and larger size, ...]. Between the
    indices that were solved stands the formula with a cubic, in the root of k, of what it leaves at them."""
    from truth import four

    one = formula(sizes, m, n, imag, shapes)
    left = [a - b for a, b in zip((ext, sca, m), stack([[one(k, x) for x in sizes] for k in imag]))]
    rows = stack([[one(k, x) for x in (*sizes, *larger)] for k in fine])
    for i, k in enumerate(fine):
        for b, w in four(np.sqrt(imag), np.sqrt(k)):
            for q, v in zip(rows, left):
                q[i, : len(sizes)] += w * v[b]
    return rows
