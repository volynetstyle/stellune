"""The sky by day over a flat ground, for any particles: radiance per unit of the Sun's irradiance.

PythonicDISORT gives the brightness without polarisation; sasktran2 with 16 streams gives what polarisation adds, as a factor.
That factor is the same as with 48 streams to 0.01 % (tools/hazy.py).
"""

import warnings

import numpy as np
import transfer
from PythonicDISORT import pydisort
from scipy.special import erf

warnings.filterwarnings("ignore", module="PythonicDISORT")

EDGE = np.array([0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6.5, 8, 10, 13, 17, 23, 32, 100]) * 1000.0
AIR_HEIGHT = 7600.0
STREAMS, MOMENTS = 32, 1200  # 16 streams differ from 64 by 0.003 %: its correction of the aureole is good
AIR = transfer.rayleigh(0.0279, MOMENTS)


def shares(height, base=0.0):
    """Which part of an exponential layer lies in each shell, from the ground up."""
    f = np.exp(-EDGE / height)
    return (f[:-1] - f[1:]) / (1 - f[-1])


def layers(air, gas, depth, albedo, height):
    """Per shell from the ground up: scattering of air, scattering of particles, absorption."""
    a, p = shares(AIR_HEIGHT), shares(height)
    o = np.exp(-0.5 * (((EDGE[1:] + EDGE[:-1]) / 2 - 22000) / 5000) ** 2) * np.diff(EDGE)
    return air * a, depth * albedo * p, depth * (1 - albedo) * p + gas * o / o.sum()


def stratosphere(high):
    """Scattering per shell and greek coefficients of a layer at 20 km; high = (depth, greek) of droplets that absorb nothing."""
    if high is None:
        return np.zeros(EDGE.size - 1), np.zeros_like(AIR)
    f = np.diff(0.5 * (1 + erf((EDGE - 20000) / 3000 / np.sqrt(2))))
    return high[0] * f / f.sum(), high[1]


def plain(air, gas, depth, albedo, greek, ground, sza, view_zenith, azimuth, height, streams=STREAMS, high=None):
    """Without polarisation. Any number of directions."""
    r, p, k = layers(air, gas, depth, albedo, height)
    q, droplets = stratosphere(high)
    s = r + p + q
    odd = 2 * np.arange(MOMENTS) + 1
    chi = (r[:, None] * AIR[0] + p[:, None] * greek[0] + q[:, None] * droplets[0]) / s[:, None] / odd
    chi[:, 0] = 1
    tau, w = s + k, np.minimum(s / (s + k), 1 - 1e-9)
    down = slice(None, None, -1)
    chi, tau, w = chi[down], tau[down], w[down]
    u = pydisort(np.cumsum(tau), w, chi, np.cos(np.radians(sza)), 1.0, 0.0, streams, f_arr=np.maximum(chi[:, streams], 0), NT_cor=True, BDRF=[ground], interpolate_mu=True)[-1]
    end = np.cumsum(tau)[-1]
    out = np.empty(len(view_zenith))
    for v in np.unique(view_zenith):
        i = view_zenith == v
        out[i] = np.ravel(u(-np.cos(np.radians(v)), end, np.radians(azimuth[i])))
    return out


def polarisation(air, gas, depth, albedo, greek, ground, sza, view_zenith, azimuth, height, high=None):
    r, p, k = layers(air, gas, depth, albedo, height)
    q, droplets = stratosphere(high)
    h = np.diff(EDGE)
    # levels in the middle of the shells: a factor near 1 needs no more
    z = np.concatenate([[0], (EDGE[1:-1] + EDGE[:-2]) / 2, [EDGE[-1]]])
    at = lambda q: np.concatenate([[q[0] / h[0]], q[:-1] / h[:-1], [q[-1] / h[-1]]])
    r, p, k, q = at(r), at(p), at(k), at(q)
    s = r + p + q
    g = (r * AIR[:, :200, None] + p * greek[:, :200, None] + q * droplets[:, :200, None]) / s
    kw = dict(streams=16, radius=10 * transfer.RADIUS_M)
    args = (z, (s + k)[:, None], (s / (s + k))[:, None], g[..., None], sza, np.clip(view_zenith, transfer.CELL + 0.1, None), azimuth, ground)
    return transfer.sky(*args, stokes=3, **kw)[0, :, 0] / transfer.sky(*args, stokes=1, **kw)[0, :, 0]


def sky(air, gas, depth, albedo, greek, ground, sza, view_zenith, azimuth, height=2000.0, high=None):
    v, a = np.asarray(view_zenith, float), np.asarray(azimuth, float)
    q = (air, gas, depth, albedo, greek, ground, sza, v, a, height)
    return plain(*q, high=high) * polarisation(*q, high=high)
