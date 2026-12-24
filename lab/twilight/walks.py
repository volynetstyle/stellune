"""The random walks of walk.py for light without polarisation, with several suns and several lights at once: one set of paths serves them all.

The walks themselves and the line of sight stay straight, and the angle of scattering is counted from the Sun's true place: between the lights only
that differs which reaches the air. The noise of their ratio is far smaller than that of either.

walk.py passes through the shells three times for a stretch of its way: to choose where sunlight comes in, to find the end, to find the next meeting.
Here one pass serves all of it. The chances with which a place is chosen are only nearly those of walk.py; what is found there is divided by them, so
they change the noise and not the result.
"""

import numpy as np
from numba import njit, prange
from sunlight import ANGLE_STEP
from walk import BINS, STEP, across, cumulative


@njit(cache=True, fastmath=True)
def stretch(x, d, edge, inverse, ext, scattering, room, shell):
    """The straight way from x along d to the end of the air. Returns (shells on it, does it end on the ground, its optical path).

    For each shell in room: where it begins and ends, the optical path before it, 1 / radius where it begins and ends, and how much light it would
    send if it were lit, nearly.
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
    s, tau, left, near, m = 0.0, 0.0, 1.0, 1 / r, 0
    down = b < 0
    while True:
        q = edge[i] ** 2 - p2
        if down and q > 0:
            t = -b - np.sqrt(q)
            ahead, far = i - 1, inverse[i]
        else:
            down = False
            t = -b + np.sqrt(max(edge[i + 1] ** 2 - p2, 0.0))
            ahead, far = i + 1, inverse[i + 1]
        t = max(t, s)
        depth = (t - s) * ext[i]
        room[0, m] = s
        room[1, m] = t
        room[2, m] = tau
        room[3, m] = near
        room[4, m] = far
        room[5, m] = scattering[i] * (t - s) * left / (1 + 0.5 * depth)
        shell[m] = i
        m += 1
        left /= 1 + depth * (1 + 0.5 * depth)
        tau += depth
        s, near = t, far
        if ahead < 0 or ahead >= n:
            return m, ahead < 0, tau
        i = ahead


@njit(cache=True, fastmath=True)
def meeting(x, d, sun, m, room, shell, bright, ext, sums):
    """Chooses a place on the stretch, by the light it is expected to send: (distance, optical path to it, shell, chance per metre), 0 if all is dark."""
    xs = x[0] * sun[0] + x[1] * sun[1] + x[2] * sun[2]
    ds = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]
    whole = 0.0
    for k in range(m):
        c = max((xs + room[0, k] * ds) * room[3, k], (xs + room[1, k] * ds) * room[4, k])
        whole += room[5, k] * bright[min(max(int((c + 1) * 0.5 * BINS), 0), BINS - 1), shell[k]]
        sums[k] = whole
    if whole <= 0:
        return 0.0, 0.0, 0, 0.0
    k = min(np.searchsorted(sums[:m], np.random.random() * whole), m - 1)
    while k > 0 and sums[k] == sums[k - 1]:
        k -= 1
    share = (sums[k] - (sums[k - 1] if k else 0.0)) / whole
    s, t = room[0, k], room[1, k]
    at = s + np.random.random() * (t - s)
    return at, room[2, k] + (at - s) * ext[shell[k]], shell[k], share / (t - s)


@njit(cache=True)
def shine(light, edge, r, c, out):
    """The lights at the radius r, c the cosine between the vertical and the Sun: straight lines between edges and between angles."""
    a = np.degrees(np.arccos(min(max(c, -1.0), 1.0))) / ANGLE_STEP
    i = min(max(np.searchsorted(edge, r) - 1, 0), edge.size - 2)
    f = min(max((r - edge[i]) / (edge[i + 1] - edge[i]), 0.0), 1.0)
    j = min(int(a), light.shape[2] - 2)
    g = min(a - j, 1.0)
    for k in range(light.shape[0]):
        low = light[k, i, j] * (1 - g) + light[k, i, j + 1] * g
        high = light[k, i + 1, j] * (1 - g) + light[k, i + 1, j + 1] * g
        out[k] = low * (1 - f) + high * f


@njit(cache=True)
def brightest(light, shells):
    """[bins of the cosine, shells] the most light there may be: only for choosing. The bin is moved nearer to the Sun, so that no lit place is
    forgotten."""
    out = np.zeros((BINS, shells))
    for j in range(BINS):
        c = min(-1 + 2 * (j + 1) / BINS + 0.01, 1.0)
        k = min(int(np.degrees(np.arccos(c)) / ANGLE_STEP), light.shape[2] - 1)
        for i in range(shells):
            for m in range(light.shape[0]):
                out[j, i] = max(out[j, i], light[m, i, k], light[m, i + 1, k])
    return out


@njit(cache=True)
def walk(edge, sca, ext, phase, cdf, suns, view, albedo, walks, seed, light, bright, mean, cov):
    """Fills the mean radiance per unit of solar irradiance for each sun and light, and for each sun the covariance of the means."""
    np.random.seed(seed)
    kinds, count, lights = sca.shape[0], suns.shape[0], light.shape[0]
    scattering = np.zeros(ext.size)
    for k in range(kinds):
        scattering += sca[k]
    inverse = 1 / edge
    size = 2 * ext.size + 4
    room, shell, sums = np.zeros((6, size)), np.zeros(size, np.int64), np.zeros(size)
    here, got = np.zeros(lights), np.zeros((count, lights))
    total, cross = np.zeros((count, lights)), np.zeros((count, lights, lights))
    x0 = np.array([0.0, 0.0, edge[0] * (1 + 1e-12)])
    for _ in range(walks):
        x = x0.copy()
        d = view.copy()
        w = 1.0
        got[:] = 0
        for order in range(1000):
            m, floor, whole = stretch(x, d, edge, inverse, ext, scattering, room, shell)
            # sunlight turned into the walk once for every sun, from the whole of this stretch
            for n in range(count):
                sun = suns[n]
                at, before, i, chance = meeting(x, d, sun, m, room, shell, bright, ext, sums)
                if chance > 0:
                    a, b, c = x[0] + at * d[0], x[1] + at * d[1], x[2] + at * d[2]
                    r = np.sqrt(a * a + b * b + c * c)
                    shine(light, edge, r, (a * sun[0] + b * sun[1] + c * sun[2]) / r, here)
                    u = np.degrees(np.arccos(min(max(d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2], -1.0), 1.0))) / STEP
                    j = min(int(u), phase.shape[1] - 2)
                    turned = 0.0
                    for k in range(kinds):
                        turned += sca[k, i] * (phase[k, j] * (1 - (u - j)) + phase[k, j + 1] * (u - j))
                    add = w * turned * np.exp(-before) / (4 * np.pi) / chance
                    for k in range(lights):
                        got[n, k] += add * here[k]
            share = 1 - np.exp(-whole)
            ground = False
            if floor:
                # the ground takes its true share
                if np.random.random() >= share:
                    ground = True
            else:
                w *= share
            if ground:
                up = x + room[1, m - 1] * d
                up /= np.sqrt(np.sum(up * up))
                x = up * edge[0] * (1 + 1e-12)
                w *= albedo
                for n in range(count):
                    c = np.sum(up * suns[n])
                    if c > 0:
                        shine(light, edge, edge[0], c, here)
                        for k in range(lights):
                            got[n, k] += w * c / np.pi * here[k]
                # Lambert's direction
                a = np.sqrt(np.random.random())
                turn = 2 * np.pi * np.random.random()
                side = across(up, np.array([1.0, 0.0, 0.0]) if abs(up[0]) < 0.9 else np.array([0.0, 1.0, 0.0]))
                side /= np.sqrt(np.sum(side * side))
                d = np.sqrt(1 - a * a) * (np.cos(turn) * side + np.sin(turn) * across(up, side)) + a * up
            else:
                stop = min(-np.log(1 - np.random.random() * share), whole * (1 - 1e-12))
                k = min(max(np.searchsorted(room[2, :m], stop, side="right") - 1, 0), m - 1)
                i = shell[k]
                x = x + (room[0, k] + (stop - room[2, k]) / ext[i]) * d
                w *= scattering[i] / ext[i]
                u = np.random.random() * scattering[i]
                k = 0
                while k < kinds - 1 and u > sca[k, i]:
                    u -= sca[k, i]
                    k += 1
                u = np.random.random()
                j = min(max(np.searchsorted(cdf[k], u) - 1, 0), cdf.shape[1] - 2)
                angle = np.radians(STEP * (j + (u - cdf[k, j]) / max(cdf[k, j + 1] - cdf[k, j], 1e-300)))
                turn = 2 * np.pi * np.random.random()
                side = across(d, np.array([1.0, 0.0, 0.0]) if abs(d[0]) < 0.9 else np.array([0.0, 1.0, 0.0]))
                side /= np.sqrt(np.sum(side * side))
                d = np.cos(angle) * d + np.sin(angle) * (np.cos(turn) * side + np.sin(turn) * across(d, side))
            d /= np.sqrt(np.sum(d * d))
            # a walk of little weight ends by lot
            if w < 0.05:
                if np.random.random() < 0.5:
                    break
                w *= 2
        for n in range(count):
            for k in range(lights):
                total[n, k] += got[n, k]
                for j in range(lights):
                    cross[n, k, j] += got[n, k] * got[n, j]
    for n in range(count):
        for k in range(lights):
            mean[n, k] = total[n, k] / walks
        for k in range(lights):
            for j in range(lights):
                cov[n, k, j] = (cross[n, k, j] / walks - mean[n, k] * mean[n, j]) / walks


@njit(parallel=True, cache=True)
def many(edge, sca, ext, phase, cdf, suns, views, albedo, walks, seeds, light, bright):
    shape = views.shape[0], suns.shape[0], light.shape[0]
    mean, cov = np.zeros(shape), np.zeros((shape[0], shape[1], shape[2], shape[2]))
    for m in prange(views.shape[0]):
        walk(edge, sca, ext, phase, cdf, suns, views[m], albedo, walks, seeds[m], light, bright, mean[m], cov[m])
    return mean, cov


def sky(edge, sca, absorption, tables, light, sun_zenith, view_zenith, azimuth, albedo, walks, parts=8, seed=1):
    """Radiance [suns, directions, lights] per unit of solar irradiance and the covariance of its noise, `walks` paths for a direction. Angles in
    degrees, lengths in metres."""
    s, v, a = (np.radians(np.atleast_1d(q).astype(float)) for q in (sun_zenith, view_zenith, azimuth))
    views = np.stack([np.sin(v) * np.cos(a), np.sin(v) * np.sin(a), np.cos(v)], 1)
    suns = np.stack([np.sin(s), 0 * s, np.cos(s)], 1)
    phase = np.array([t[0] for t in tables])
    cdf = np.array([cumulative(p) for p in phase])
    # each thread takes a run of neighbours: the directions follow one another, so that every run has all of them
    seeds = np.array([seed + 7919 * k + 1000 * i for k in range(parts) for i in range(len(views))])
    mean, cov = many(edge, sca, sca.sum(0) + absorption, phase, cdf, suns, np.tile(views, (parts, 1)), albedo, walks // parts, seeds, light, brightest(light, sca.shape[1]))
    shape = parts, len(views), len(suns), light.shape[0]
    return mean.reshape(shape).mean(0).swapaxes(0, 1), (cov.reshape(*shape, shape[-1]).sum(0) / parts**2).swapaxes(0, 1)
