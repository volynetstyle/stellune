"""The random walks of walk.py for light without polarisation, with several suns at once: one set of paths, each sun's light taken from a table.

The walks themselves and the line of sight stay straight, and the angle of scattering is counted from the Sun's true place: between the suns only
the light differs that reaches the air. The noise of their ratio is far smaller than that of either.
"""

import numpy as np
from numba import njit, prange
from sunlight import ANGLE_STEP
from walk import BINS, STEP, across, cumulative, leave, look, pick


@njit(cache=True)
def shine(light, edge, x, sun, out):
    """The lights at the place x: straight lines between edges and between angles."""
    r = np.sqrt(np.sum(x * x))
    a = np.degrees(np.arccos(min(max(np.sum(x * sun) / r, -1.0), 1.0))) / ANGLE_STEP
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
    """For pick: how much light a shell and a bin of the cosine may have. The bin is moved nearer to the Sun, so that no lit place is forgotten."""
    out = np.zeros((shells, BINS))
    for i in range(shells):
        for j in range(BINS):
            c = min(-1 + 2 * (j + 1) / BINS + 0.01, 1.0)
            k = min(int(np.degrees(np.arccos(c)) / ANGLE_STEP), light.shape[2] - 1)
            for m in range(light.shape[0]):
                out[i, j] = max(out[i, j], light[m, i, k], light[m, i + 1, k])
    return out


@njit(cache=True)
def walk(edge, sca, ext, table, cdf, sun, view, albedo, walks, seed, light, bright, mean, cov):
    """Fills the mean radiance per unit of solar irradiance for each light, and the covariance of the means."""
    np.random.seed(seed)
    path = np.zeros(1)
    kinds, suns = sca.shape[0], light.shape[0]
    scattering = np.zeros(ext.size)
    for k in range(kinds):
        scattering += sca[k]
    room = np.zeros((5, 2 * ext.size + 4))
    got, here, total, cross = np.zeros(suns), np.zeros(suns), np.zeros(suns), np.zeros((suns, suns))
    x0 = np.array([0.0, 0.0, edge[0] * (1 + 1e-12)])
    for _ in range(walks):
        x = x0.copy()
        d = view.copy()
        w = 1.0
        got[:] = 0
        for order in range(1000):
            # sunlight turned into the walk once, from the whole of this stretch
            at, before, i, chance = pick(x, d, sun, edge, scattering, ext, bright, room)
            if chance > 0:
                shine(light, edge, x + at * d, sun, here)
                angle = np.degrees(np.arccos(min(max(np.sum(d * sun), -1.0), 1.0)))
                turned = 0.0
                for k in range(kinds):
                    turned += sca[k, i] * look(table, k, angle)[0]
                add = w * turned * np.exp(-before) / (4 * np.pi) / chance
                for k in range(suns):
                    got[k] += add * here[k]
            end, whole, length = leave(x, d, edge, ext, 1e30, path)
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
                w *= albedo
                c = np.sum(up * sun)
                if c > 0:
                    shine(light, edge, x, sun, here)
                    for k in range(suns):
                        got[k] += w * c / np.pi * here[k]
                # Lambert's direction
                a = np.sqrt(np.random.random())
                turn = 2 * np.pi * np.random.random()
                side = across(up, np.array([1.0, 0.0, 0.0]) if abs(up[0]) < 0.9 else np.array([0.0, 1.0, 0.0]))
                side /= np.sqrt(np.sum(side * side))
                d = np.sqrt(1 - a * a) * (np.cos(turn) * side + np.sin(turn) * across(up, side)) + a * up
            else:
                i = min(max(np.searchsorted(edge, r) - 1, 0), ext.size - 1)
                scattered = 0.0
                for k in range(kinds):
                    scattered += sca[k, i]
                w *= scattered / ext[i]
                u = np.random.random() * scattered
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
        for k in range(suns):
            total[k] += got[k]
            for m in range(suns):
                cross[k, m] += got[k] * got[m]
    for k in range(suns):
        mean[k] = total[k] / walks
    for k in range(suns):
        for m in range(suns):
            cov[k, m] = (cross[k, m] / walks - mean[k] * mean[m]) / walks


@njit(parallel=True, cache=True)
def many(edge, sca, ext, table, cdf, sun, views, albedo, walks, seeds, light, bright):
    mean, cov = np.zeros((views.shape[0], light.shape[0])), np.zeros((views.shape[0], light.shape[0], light.shape[0]))
    for m in prange(views.shape[0]):
        walk(edge, sca, ext, table, cdf, sun, views[m], albedo, walks, seeds[m], light, bright, mean[m], cov[m])
    return mean, cov


def sky(edge, sca, absorption, tables, light, sun_zenith, view_zenith, azimuth, albedo, walks, parts=8, seed=1):
    """Radiance [directions, lights] per unit of solar irradiance and the covariance of its noise. Angles in degrees, lengths in metres."""
    s, v, a = np.radians(sun_zenith), np.radians(np.atleast_1d(view_zenith).astype(float)), np.radians(np.atleast_1d(azimuth).astype(float))
    views = np.array([np.sin(v) * np.cos(a), np.sin(v) * np.sin(a), np.cos(v)]).T
    table = np.ascontiguousarray(np.array(tables))
    cdf = np.array([cumulative(t[0]) for t in table])
    # each thread takes a run of neighbours: the directions follow one another, so that every run has all of them
    seeds = np.array([seed + 7919 * k + 1000 * i for k in range(parts) for i in range(len(views))])
    mean, cov = many(edge, sca, sca.sum(0) + absorption, table, cdf, np.array([np.sin(s), 0.0, np.cos(s)]), np.tile(views, (parts, 1)), albedo, walks // parts, seeds, light, brightest(light, sca.shape[1]))
    shape = (parts, len(views), light.shape[0])
    return mean.reshape(shape).mean(0), cov.reshape(*shape, light.shape[0]).sum(0) / parts**2
