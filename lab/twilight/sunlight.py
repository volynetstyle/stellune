"""Sunlight inside a round atmosphere that bends it, for random walks that add this light at every meeting.

Shells as in walk.py: a shell has one extinction, and n r, which Bouguer's invariant needs, runs in a straight line between its edges. A ray is
told by p = n r sin(its angle to the vertical), the same all along it. How long it is inside a shell and what angle it sweeps at the Earth's
centre are then closed formulas; without refraction they are those of straight lines.

Radiance over n² is kept along a ray. So bending changes the Sun's light twice: the ray takes another way through the air, and the disc is seen
flattened, under a smaller angle, so that it lights less (Uhl & Reddmann 2004, doi 10.5194/acp-4-1399-2004). Three lights are made:
  0  straight rays, as the program and walk.py have them;
  1  bent rays;
  2  bent rays with the disc left round: what comes out if only the way through the air is changed.
"""

import numpy as np
from numba import njit, prange

SUN = 0.26656  # degrees, the radius of the disc from 1 au
ANGLE_STEP = 0.05  # degrees
ANGLES = np.arange(0, 104 + ANGLE_STEP / 2, ANGLE_STEP)  # from the vertical to the Sun's true place
CUTS = np.linspace(-1, 1, 65)  # of the disc, across the horizon, in its radii
SHARE = np.diff((np.arcsin(CUTS) + CUTS * np.sqrt(1 - CUTS**2)) / np.pi)  # of its area between two cuts


@njit(parallel=True, cache=True)
def rays(edge, q, ext, start, slant):
    """From edge `start` along rays at the angles `slant` to the vertical: how far they bend (both in radians), and their optical depth.

    edge [n+1] radii upwards, q = n r there, ext [n]. The ray comes from slant + bend. One that meets the ground has an infinite depth.
    """
    n = ext.size
    bend, depth = np.zeros(slant.size), np.zeros(slant.size)
    k = (edge[1:] - edge[:-1]) / (q[1:] - q[:-1])
    more = k * (q[1:] + q[:-1]) / (edge[1:] + edge[:-1]) - 1
    for m in prange(slant.size):
        p = q[start] * np.sin(slant[m])
        b, t = 0.0, 0.0
        if slant[m] > 0.5 * np.pi:
            # down to the closest approach, and the same way up again to this edge
            j = start - 1
            while j >= 0:
                low, high = max(q[j], p), q[j + 1]
                sl, sh = np.sqrt(max(low * low - p * p, 0.0)), np.sqrt(max(high * high - p * p, 0.0))
                b += 2 * more[j] * (np.arctan2(sh, p) - np.arctan2(sl, p))
                t += 2 * ext[j] * k[j] * (sh - sl)
                if q[j] <= p:
                    break
                j -= 1
            if p < q[0] * (1 - 1e-12):
                t = np.inf
        for j in range(start, n):
            sl, sh = np.sqrt(max(q[j] * q[j] - p * p, 0.0)), np.sqrt(max(q[j + 1] * q[j + 1] - p * p, 0.0))
            b += more[j] * (np.arctan2(sh, p) - np.arctan2(sl, p))
            t += ext[j] * k[j] * (sh - sl)
        bend[m], depth[m] = b, t
    return bend, depth


def seen(edge, q, ext, start):
    """All rays that reach an edge from the sky, down to the one that grazes the ground: angle to the vertical, to the true place, depth."""
    last = np.pi - np.arcsin(q[0] / q[start]) if start else 0.5 * np.pi
    first = np.radians(75)
    slant = np.concatenate([np.radians(np.arange(0, 75, 0.25)), np.linspace(first, last, int(np.degrees(last - first) / 0.01) + 2)])
    bend, depth = rays(edge, q, ext, start, slant)
    true = slant + bend
    assert np.all(np.diff(true) > 0), "two rays come from one place of the sky"
    return slant, true, depth


def running(y, x):
    return np.concatenate([[0], np.cumsum(0.5 * (y[1:] + y[:-1]) * np.diff(x))])


def averaged(true, light, disc=SUN):
    """The disc's mean at ANGLES from the running sum of light over the sky: between two cuts, what is added over how far."""
    sums = np.interp(ANGLES[:, None] + disc * CUTS, np.degrees(true), np.degrees(light))
    out = np.diff(sums, axis=1) / (disc * np.diff(CUTS)) @ SHARE
    out[ANGLES < 1] = out[np.searchsorted(ANGLES, 1)]  # the disc around the vertical: no cut may pass it
    return out


def lights(edge, ext, refractivity, disc=SUN):
    """[3, edges, ANGLES] the Sun's light on a surface that faces it over its light above the air. refractivity n - 1 at the edges, disc its radius."""
    out = np.zeros((3, edge.size, ANGLES.size))
    for i in range(edge.size):
        slant, true, depth = seen(edge, edge, ext, i)
        out[0, i] = averaged(true, running(np.exp(-depth), true), disc)
        n = 1 + refractivity
        slant, true, depth = seen(edge, edge * n, ext, i)
        through = np.exp(-depth)
        flat = np.ones(slant.size)
        flat[1:] = n[i] ** 2 * np.sin(slant[1:]) / np.sin(true[1:])
        out[1, i] = averaged(true, running(through * flat, slant), disc)
        out[2, i] = averaged(true, running(through, true), disc)
    return out


def kept(edge, refractivity, table=None):
    """Light that crosses a vertical line in air that does not dim: over what the rays carry. [Sun's angles, lights 1 and 2]; 1 is right."""
    clear = np.zeros(edge.size - 1)
    table = lights(edge, clear, refractivity) if table is None else table
    n = 1 + refractivity
    q = edge * n
    said = []
    for sun in (91, 92, 94, 96, 98):
        p = np.empty(edge.size)
        for i in range(edge.size):
            slant, true, _ = seen(edge, q, clear, i)
            p[i] = q[i] * np.sin(np.interp(np.radians(sun), true, slant)) if np.radians(sun) < true[-1] else 0
        i = np.flatnonzero(p > q[0] + 6000)  # the whole disc is above the ground
        at = np.searchsorted(ANGLES, sun - 1e-6)
        carried = [np.trapezoid(table[k, i, at] / n[i], edge[i]) * np.sin(np.radians(sun)) for k in (1, 2)]
        said.append(np.array(carried) / (p[i[-1]] - p[i[0]]))
    return np.array(said)


def flattened(edge, refractivity, height=10e3, at=(91, 92, 94, 96)):
    """What is left of the light after spreading along the ray that came closest at `height`, where the Sun is `at` degrees from the vertical."""
    n = 1 + refractivity
    q = edge * n
    clear = np.zeros(edge.size - 1)
    p = np.interp(edge[0] + height, edge, q)
    angle, left = [], []
    for i in np.flatnonzero(q > p * (1 + 1e-9)):
        slant = np.pi - np.arcsin(p / q[i]) + np.radians([-0.02, 0, 0.02])
        if slant[0] <= 0.5 * np.pi:
            continue
        true = slant + rays(edge, q, clear, i, slant)[0]
        angle.append(np.degrees(true[1]))
        left.append(n[i] ** 2 * np.sin(slant[1]) / np.sin(true[1]) * (slant[2] - slant[0]) / (true[2] - true[0]))
    return np.interp(at, angle, left)
