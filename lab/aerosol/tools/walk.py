"""A second, independent transport: polarised light in a round atmosphere by random walks from the eye.

It shares nothing with sasktran2 but the medium. Shells are homogeneous; the Sun is a point without refraction; the ground is Lambert's.
Walks go backwards: the row (1 0 0 0) is carried through the matrices, and at every meeting the Sun's light is added.
"""

import numpy as np
from numba import njit

STEP = 0.02  # degrees, tables of the phase matrix
BINS = 800
GRID = np.arange(0, 180 + STEP / 2, STEP)


def rayleigh(depolarisation):
    """P11 P12 P22 P33 P34 P44 of air on GRID."""
    d = (1 - depolarisation) / (1 + depolarisation / 2)
    e = (1 - 2 * depolarisation) / (1 - depolarisation)
    c = np.cos(np.radians(GRID))
    a = 0.75 * d
    return np.array([a * (1 + c * c) + 1 - d, -a * (1 - c * c), a * (1 + c * c), 2 * a * c, 0 * c, 2 * a * c * e])


def spheres(p, angles):
    """The same six from P11 P12 P33 P34 of spheres."""
    p11, p12, p33, p34 = (np.interp(GRID, angles, q) for q in p)
    return np.array([p11, p12, p11, p33, p34, p33])


def cumulative(p11):
    """Where the angle falls for a number between 0 and 1."""
    mu = np.cos(np.radians(GRID))
    f = np.concatenate([[0], np.cumsum(0.5 * (p11[1:] + p11[:-1]) * (mu[:-1] - mu[1:]))])
    return f / f[-1]


@njit(cache=True, fastmath=True)
def leave(x, d, edge, ext, stop, path):
    """Goes from x along d until the optical path `stop` is used up. Returns (how it ended, optical path, length).

    0: stopped inside, 1: left at the top, 2: met the ground. edge [n+1] radii upwards, ext [n].
    """
    n = ext.size
    r2 = x[0] ** 2 + x[1] ** 2 + x[2] ** 2
    b = x[0] * d[0] + x[1] * d[1] + x[2] * d[2]
    r = np.sqrt(r2)
    i = min(max(np.searchsorted(edge, r) - 1, 0), n - 1)
    # standing on an edge: the shell is the one ahead
    if b >= 0 and i < n - 1 and r >= edge[i + 1] * (1 - 1e-13):
        i += 1
    if b < 0 and i > 0 and r <= edge[i] * (1 + 1e-13):
        i -= 1
    p2 = r2 - b * b
    s = 0.0
    tau = 0.0
    down = b < 0
    while True:
        if down:
            q = edge[i] ** 2 - p2
            if q > 0:
                t = -b - np.sqrt(q)
                ahead = i - 1
            else:
                down = False
                t = -b + np.sqrt(max(edge[i + 1] ** 2 - p2, 0.0))
                ahead = i + 1
        else:
            t = -b + np.sqrt(max(edge[i + 1] ** 2 - p2, 0.0))
            ahead = i + 1
        t = max(t, s)
        more = (t - s) * ext[i]
        if tau + more >= stop:
            return 0, stop, s + (stop - tau) / ext[i]
        tau += more
        s = t
        path[0] = tau
        if ahead < 0:
            return 2, tau, s
        if ahead >= n:
            return 1, tau, s
        i = ahead


@njit(cache=True, fastmath=True)
def across(d, e):
    return np.array([d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]])


@njit(cache=True, fastmath=True)
def lit(edge, ext, sun):
    """An upper bound of the Sun's transmission in each shell and bin of the cosine to the Sun: only for choosing."""
    n = ext.size
    out = np.zeros((n, BINS))
    path = np.zeros(1)
    for i in range(n):
        for j in range(BINS):
            c = min(-1 + 2 * (j + 1) / BINS, 1.0)
            x = np.array([0.0, 0.0, edge[i + 1] * (1 - 1e-12)])
            how, tau, _ = leave(x, np.array([np.sqrt(max(1 - c * c, 0.0)), 0.0, c]), edge, ext, 1e30, path)
            out[i, j] = np.exp(-tau) if how == 1 else 0.0
    return out


@njit(cache=True, fastmath=True)
def pick(x, d, sun, edge, scattered, ext, bright, room):
    """Chooses a point of the segment from x along d in proportion to the light it is expected to send.

    Returns (distance, optical path to it, shell, chance per metre); the chance is 0 if the whole segment is dark.
    """
    n = ext.size
    r2 = np.sum(x * x)
    b = np.sum(x * d)
    p2 = r2 - b * b
    xs = np.sum(x * sun)
    ds = np.sum(d * sun)
    r = np.sqrt(r2)
    i = min(max(np.searchsorted(edge, r) - 1, 0), n - 1)
    if b >= 0 and i < n - 1 and r >= edge[i + 1] * (1 - 1e-13):
        i += 1
    if b < 0 and i > 0 and r <= edge[i] * (1 + 1e-13):
        i -= 1
    s, tau, all_, m = 0.0, 0.0, 0.0, 0
    down = b < 0
    while True:
        ahead = i + 1
        q = edge[i] ** 2 - p2
        if down and q > 0:
            t = -b - np.sqrt(q)
            ahead = i - 1
        else:
            down = False
            t = -b + np.sqrt(max(edge[i + 1] ** 2 - p2, 0.0))
        t = max(t, s)
        mid = 0.5 * (s + t)
        c = max((xs + s * ds) / np.sqrt(r2 + 2 * s * b + s * s), (xs + t * ds) / np.sqrt(r2 + 2 * t * b + t * t))
        j = min(max(int((c + 1) * 0.5 * BINS), 0), BINS - 1)
        depth = (t - s) * ext[i]
        mean = np.exp(-tau) * (1 - np.exp(-depth)) / max(depth, 1e-300) if depth > 1e-9 else np.exp(-tau)
        all_ += scattered[i] * (t - s) * mean * bright[i, j]
        room[0, m], room[1, m], room[2, m], room[3, m], room[4, m] = s, t, tau, i, all_
        m += 1
        tau += depth
        s = t
        if ahead < 0 or ahead >= n:
            break
        i = ahead
    if all_ <= 0:
        return 0.0, 0.0, 0, 0.0
    u = np.random.random() * all_
    k = min(np.searchsorted(room[4, :m], u), m - 1)
    while k > 0 and room[4, k] == room[4, k - 1]:
        k -= 1
    share = (room[4, k] - (room[4, k - 1] if k else 0.0)) / all_
    s, t = room[0, k], room[1, k]
    at = s + np.random.random() * (t - s)
    i = int(room[3, k])
    return at, room[2, k] + (at - s) * ext[i], i, share / (t - s)


@njit(cache=True, fastmath=True)
def look(table, k, angle):
    u = angle / STEP
    i = min(int(u), table.shape[2] - 2)
    f = u - i
    return table[k, :, i] * (1 - f) + table[k, :, i + 1] * f


@njit(cache=True, fastmath=True)
def walk(edge, sca, ext, table, cdf, sun, view, albedo, walks, seed, polarised, orders):
    """Mean radiance per unit of solar irradiance and the variance of the mean. sca [kinds, shells], ext [shells]."""
    np.random.seed(seed)
    big = 1e30
    path = np.zeros(1)
    kinds = sca.shape[0]
    scattering = np.zeros(ext.size)
    for k in range(kinds):
        scattering += sca[k]
    bright = lit(edge, ext, sun)
    room = np.zeros((5, 2 * ext.size + 4))
    total = 0.0
    square = 0.0
    x0 = np.array([0.0, 0.0, edge[0] * (1 + 1e-12)])
    for _ in range(walks):
        x = x0.copy()
        d = view.copy()
        e = across(d, np.array([0.0, 1.0, 0.0]) if abs(d[1]) < 0.9 else np.array([1.0, 0.0, 0.0]))
        e /= np.sqrt(np.sum(e * e))
        w = np.array([1.0, 0.0, 0.0, 0.0])
        got = 0.0
        for order in range(orders):
            # the Sun's light turned into the walk once, from the whole of this stretch
            f = across(d, e)
            at, before, i, chance = pick(x, d, sun, edge, scattering, ext, bright, room)
            if chance > 0:
                how, tau, _ = leave(x + at * d, sun, edge, ext, big, path)
                if how == 1:
                    c = min(max(np.sum(d * sun), -1.0), 1.0)
                    angle = np.degrees(np.arccos(c))
                    p = np.sum(sun * e)
                    q = np.sum(sun * f)
                    s2 = p * p + q * q
                    m0 = 0.0
                    m1 = 0.0
                    for k in range(kinds):
                        m = look(table, k, angle)
                        m0 += sca[k, i] * m[0]
                        m1 += sca[k, i] * m[1]
                    add = w[0] * m0
                    if s2 > 0:
                        add += (w[1] * (p * p - q * q) + w[2] * 2 * p * q) / s2 * m1
                    got += add * np.exp(-tau - before) / (4 * np.pi) / chance
            end, whole, length = leave(x, d, edge, ext, big, path)
            chance = 1 - np.exp(-whole)
            ground = False
            if end == 2:
                # the ground takes its true share
                if np.random.random() >= chance:
                    ground = True
            else:
                w *= chance
            if not ground:
                stop = -np.log(1 - np.random.random() * chance)
                _, _, length = leave(x, d, edge, ext, min(stop, whole * (1 - 1e-12)), path)
            x = x + length * d
            r = np.sqrt(np.sum(x * x))
            if ground:
                up = x / r
                x = up * edge[0] * (1 + 1e-12)
                w[1:] = 0
                w[0] *= albedo
                c = np.sum(up * sun)
                if c > 0:
                    how, tau, _ = leave(x, sun, edge, ext, big, path)
                    if how == 1:
                        got += w[0] * c * np.exp(-tau) / np.pi
                # Lambert's direction
                a = np.sqrt(np.random.random())
                ph = 2 * np.pi * np.random.random()
                side = across(up, np.array([1.0, 0.0, 0.0]) if abs(up[0]) < 0.9 else np.array([0.0, 1.0, 0.0]))
                side /= np.sqrt(np.sum(side * side))
                d = np.sqrt(1 - a * a) * (np.cos(ph) * side + np.sin(ph) * across(up, side)) + a * up
                d /= np.sqrt(np.sum(d * d))
                e = across(d, side if abs(np.sum(d * side)) < 0.9 else up)
                e /= np.sqrt(np.sum(e * e))
            else:
                i = min(max(np.searchsorted(edge, r) - 1, 0), ext.size - 1)
                scattered = 0.0
                for k in range(kinds):
                    scattered += sca[k, i]
                w *= scattered / ext[i]
                # a new direction
                u = np.random.random() * scattered
                k = 0
                while k < kinds - 1 and u > sca[k, i]:
                    u -= sca[k, i]
                    k += 1
                u = np.random.random()
                j = min(max(np.searchsorted(cdf[k], u) - 1, 0), cdf.shape[1] - 2)
                angle = STEP * (j + (u - cdf[k, j]) / max(cdf[k, j + 1] - cdf[k, j], 1e-300))
                ph = 2 * np.pi * np.random.random()
                cp, sp = np.cos(ph), np.sin(ph)
                ct, st = np.cos(np.radians(angle)), np.sin(np.radians(angle))
                plane = cp * e + sp * f
                if polarised:
                    m = look(table, k, angle)
                    q = w[1] * (cp * cp - sp * sp) + w[2] * 2 * cp * sp
                    u = -w[1] * 2 * cp * sp + w[2] * (cp * cp - sp * sp)
                    a, v = w[0], w[3]
                    w[0] = (a * m[0] + q * m[1]) / m[0]
                    w[1] = (a * m[1] + q * m[2]) / m[0]
                    w[2] = (u * m[3] - v * m[4]) / m[0]
                    w[3] = (u * m[4] + v * m[5]) / m[0]
                e = ct * plane - st * d
                d = ct * d + st * plane
                d /= np.sqrt(np.sum(d * d))
                e -= np.sum(e * d) * d
                e /= np.sqrt(np.sum(e * e))
            # a walk of little weight ends by lot
            if w[0] < 0.05:
                if np.random.random() < 0.5:
                    break
                w *= 2
        total += got
        square += got * got
    mean = total / walks
    return mean, (square / walks - mean * mean) / walks


def sky(edge, sca, absorption, tables, sza, view_zenith, azimuth, albedo, walks, seed=1, polarised=True, orders=1000):
    """edge [n+1] m from the centre; sca [kinds, n], absorption [n] in 1/m; tables: the six curves of each kind."""
    s = np.radians(sza)
    sun = np.array([np.sin(s), 0, np.cos(s)])
    table = np.array(tables)
    if not polarised:
        table[:, 1:] = 0
    cdf = np.array([cumulative(t[0]) for t in table])
    out = []
    for i, (v, a) in enumerate(zip(np.radians(np.atleast_1d(view_zenith)), np.radians(np.atleast_1d(azimuth)))):
        view = np.array([np.sin(v) * np.cos(a), np.sin(v) * np.sin(a), np.cos(v)])
        out.append(walk(np.asarray(edge, float), np.asarray(sca, float), sca.sum(0) + absorption, table, cdf, sun, view, albedo, walks, seed + 1000 * i, polarised, orders))
    mean, var = np.array(out).T
    return mean, np.sqrt(var)
