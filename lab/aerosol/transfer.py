"""The sky seen from the ground, by sasktran2 (MIT). Numbers per unit of solar irradiance at the top.

A medium is given on levels, linear in between: extinction (1/m), albedo of scattering and the phase matrix of the mix.
"""

import numpy as np
import sasktran2 as sk
from scipy.interpolate import CubicSpline

RADIUS_M = 6371000.0
CELL = 11.48  # degrees, arccos 0.98


def moments(p, angles, count):
    """The greek coefficients of a phase matrix P11 P12 P33 P34 of spheres, or of P11 alone."""
    p = np.atleast_2d(np.asarray(p, float))
    p11 = p[:1]
    p12, p33, p34 = (p[1:2], p[2:3], p[3:4]) if len(p) > 1 else (0 * p11,) * 3
    a1, a2, a3, _, b1, _ = sk.legendre.compute_greek_coefficients(p11, p12, p11, p33, p34, p33, np.asarray(angles, float), count)
    return np.array([np.asarray(q).reshape(count) for q in (a1, a2, a3, b1)])


def rayleigh(depolarisation, count):
    """Greek coefficients of air; depolarisation is the factor of unpolarised light."""
    d = (1 - depolarisation) / (1 + depolarisation / 2)
    g = np.zeros((4, count))
    g[0, 0], g[0, 2] = 1, d / 2
    g[1, 2] = 3 * d
    g[3, 2] = -np.sqrt(6) / 2 * d  # the sign of moments(): P12 of air is negative
    return g


def sky(z, ext, ssa, greek, sza, view_zenith, azimuth, albedo, *, streams=32, stokes=3, radius=RADIUS_M, orders=False, exact=None):
    """Radiance (I, or I Q U) towards the ground for one Sun and many directions.

    z [levels] m; ext, ssa [levels, waves]; greek [4, moments, levels, waves]; angles in degrees, azimuth from the Sun.
    The code has no flat Earth for a view from below: a flat one is ten radii (0.05 %); at a thousand it loses its digits.
    """
    c = sk.Config()
    c.num_stokes = stokes
    c.num_streams = streams
    c.num_singlescatter_moments = greek.shape[1]
    c.delta_m_scaling = True
    c.single_scatter_source = sk.SingleScatterSource.Exact
    c.num_threads = 1
    for k, v in (exact or {}).items():
        setattr(c, k, v)

    def run(vz, az, multiple):
        c.multiple_scatter_source = multiple
        mu0 = np.cos(np.radians(sza))
        g = sk.Geometry1D(mu0, 0, radius, np.asarray(z, float), sk.InterpolationMethod.LinearInterpolation, sk.GeometryType.Spherical)
        v = sk.ViewingGeometry()
        for a, b in zip(vz, az):
            v.add_ray(sk.SolarAnglesObserverLocation(mu0, np.radians(b), np.cos(np.radians(a)), 0.0))
        atm = sk.Atmosphere(g, c, numwavel=ext.shape[1], calculate_derivatives=False)
        atm.storage.total_extinction[:] = ext
        atm.storage.ssa[:] = ssa
        atm.leg_coeff.a1[:] = greek[0]
        if stokes == 3:
            atm.leg_coeff.a2[:], atm.leg_coeff.a3[:], atm.leg_coeff.b1[:] = greek[1:]
        atm.surface.albedo[:] = albedo
        return sk.Engine(c, g, v).calculate_radiance(atm)["radiance"].to_numpy()  # [wave, direction, stokes]

    vz, az = np.atleast_1d(np.asarray(view_zenith, float)), np.atleast_1d(np.asarray(azimuth, float))
    if orders == "none":
        return run(vz, az, sk.MultipleScatterSource.NoSource)
    if orders:
        return run(vz, az, sk.MultipleScatterSource.SuccessiveOrders)
    out = run(vz, az, sk.MultipleScatterSource.DiscreteOrdinates)
    near = np.flatnonzero((vz > 0) & (vz < CELL))
    if near.size:
        # The code keeps the multiply scattered light in steps of 0.02 of the cosine and is 1.4 % off inside the last one.
        # It is right at the zenith and outside: the arc through the zenith is redrawn from there.
        nodes = np.array([-32, -26, -20, -16, -12, 0, 12, 16, 20, 26, 32.0])
        planes, of = np.unique(az[near] % 180, return_inverse=True)
        nz = np.tile(np.maximum(np.abs(nodes), 1e-3), planes.size)
        na = (planes[:, None] + np.where(nodes < 0, 180, 0)).ravel()
        off = sk.MultipleScatterSource.NoSource
        multiple = (run(nz, na, sk.MultipleScatterSource.DiscreteOrdinates) - run(nz, na, off))[:, :, 0].reshape(-1, planes.size, nodes.size)
        single = run(vz[near], az[near], off)[:, :, 0]
        for j, i in enumerate(near):
            side = 1 if (az[i] % 360) < 180 else -1
            out[:, i, 0] = single[:, j] + CubicSpline(nodes, multiple[:, of[j]], axis=1)(side * vz[i])
            out[:, i, 1:] = np.nan  # Q and U are not redrawn
    return out


def mix(parts):
    """parts: (scattering extinction [levels, waves], absorption, greek [4, moments, waves])."""
    sca = sum(p[0] for p in parts)
    ext = sca + sum(p[1] for p in parts)
    greek = sum(p[0][None, None] * p[2][:, :, None, :] for p in parts) / sca
    return ext, sca / ext, greek


def scattering_angle(sza, view_zenith, azimuth):
    s, v, a = np.radians(sza), np.radians(view_zenith), np.radians(azimuth)
    return np.degrees(np.arccos(np.clip(np.cos(s) * np.cos(v) + np.sin(s) * np.sin(v) * np.cos(a), -1, 1)))
