"""Spheroids of random orientation, from the data set of MOPSMAP (Gasteiger & Wiegner 2018, Zenodo 1284217, GPL 2).

usage: <tar on stdin> | spheroids.py <out.npz>

Only a table is made of it: extinction, scattering and phase matrix per unit volume against size parameter, refractive index and
angle, averaged over AERONET's own distribution of aspect ratios (Dubovik 2006, as MOPSMAP gives it), half oblate, half prolate.
"""

import io
import sys
import tarfile

import numpy as np

# aspect ratio and its share
RATIO = np.array([1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8, 3.0])
SHARE = np.array([0.080, 0.119, 0.122, 0.123, 0.121, 0.115, 0.108, 0.102, 0.109])
REAL = np.array([1.32, 1.36, 1.40, 1.44, 1.48, 1.52, 1.56, 1.60])
IMAG = (0.0, 0.0345)  # the range kept
ANGLES = np.unique(np.concatenate([np.arange(0, 6, 0.1), np.arange(6, 30, 0.25), np.arange(30, 181, 1.0)]))
X = np.exp(np.arange(np.log(0.2), np.log(260), 0.05))  # size parameter of the sphere of equal volume


def wanted(name):
    """(aspect ratio, real, imaginary) of a file that is needed, or None."""
    f = name.rsplit("/", 1)[-1].removesuffix(".nc").split("_")
    if f[:2] != ["spheroid", "merged"]:
        return None
    eps, real, imag = map(float, f[2:])
    ratio = eps if eps > 1 else 1 / eps
    if abs(RATIO - ratio).min() > 0.006 or abs(REAL - real).min() > 1e-4 or not IMAG[0] <= imag <= IMAG[1]:
        return None
    return eps, real, imag


def basis(count):
    """d^l_00, d^l_02 and d^l_22 +- d^l_2-2 on ANGLES, [l, angle]."""
    mu = np.cos(np.radians(ANGLES))
    p00, p02, p2p, p2m = (np.zeros((count, mu.size)) for _ in range(4))
    p00[0], p00[1] = 1, mu
    for l in range(2, count):
        p00[l] = ((2 * l - 1) * mu * p00[l - 1] - (l - 1) * p00[l - 2]) / l
    p02[2] = -np.sqrt(6) / 4 * (1 - mu * mu)  # the sign of Hovenier's P^l_02
    p2p[2], p2m[2] = 0.25 * (1 + mu) ** 2, 0.25 * (1 - mu) ** 2
    for l in range(3, count):
        a, b = np.sqrt(l * l - 4.0), np.sqrt((l - 1) ** 2 - 4.0)
        p02[l] = ((2 * l - 1) * mu * p02[l - 1] - b * p02[l - 2]) / a
        k = (l * l - 4.0) * (l - 1)
        for q, s in ((p2p, 4), (p2m, -4)):
            q[l] = ((2 * l - 1) * (l * (l - 1) * mu - s) * q[l - 1] - l * ((l - 1) ** 2 - 4) * q[l - 2]) / k
    return p00, p02, p2p, p2m


def table(data, functions):
    """Per unit volume at X: extinction * length, scattering * length and scattering * [P11 P12 P22 P33 P34 P44]."""
    from scipy.io import netcdf_file

    v = {k: np.array(q.data) for k, q in netcdf_file(io.BytesIO(data), mmap=False).variables.items()}
    rat = float(np.ravel(v["rat"])[0])
    x = np.ravel(v["sizepara"]) * rat  # was: of the sphere of equal cross-section
    # cross-section / volume * (wavelength / 2 pi) = 3 Q / (4 x) with Q brought to the circle of equal volume
    ext, sca = (0.75 * np.ravel(v[k]) / rat**2 / x for k in ("qext", "qsca"))
    first = np.concatenate([[0], np.cumsum(np.ravel(v["lmax"]).astype(int) + 1)])
    p00, p02, p2p, p2m = functions
    keep = np.flatnonzero((x > X[0] / 1.2) & (x < X[-1] * 1.2))
    if x[keep[0]] > X[0] or x[keep[-1]] < X[-1]:
        print("  sizes", x.min(), x.max(), "do not cover the table", flush=True)
    m = np.zeros((keep.size, 6, ANGLES.size))
    for j, i in enumerate(keep):
        a1, a2, a3, a4, b1, b2 = (np.ravel(v[k])[first[i] : first[i + 1]] for k in ("a1", "a2", "a3", "a4", "b1", "b2"))
        n = min(a1.size, p00.shape[0])
        plus, minus = (a2 + a3)[:n] @ p2p[:n], (a2 - a3)[:n] @ p2m[:n]
        m[j] = a1[:n] @ p00[:n], b1[:n] @ p02[:n], (plus + minus) / 2, (plus - minus) / 2, b2[:n] @ p02[:n], a4[:n] @ p00[:n]
    lx, at = np.log(x[keep]), np.log(X)
    i = np.clip(np.searchsorted(lx, at) - 1, 0, lx.size - 2)
    f = np.clip((at - lx[i]) / (lx[i + 1] - lx[i]), 0, 1)
    line = lambda q: q[i] * (1 - f).reshape(-1, *[1] * (q.ndim - 1)) + q[i + 1] * f.reshape(-1, *[1] * (q.ndim - 1))
    return line(ext[keep]), line(sca[keep]), line(sca[keep, None, None] * m)


if __name__ == "__main__":
    functions = basis(1600)
    kinds, imags, shown = {}, set(), False
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as tar:
        for entry in tar:
            key = wanted(entry.name)
            if not key or not entry.isfile():
                continue
            data = tar.extractfile(entry).read()
            if not shown:
                from scipy.io import netcdf_file

                f = netcdf_file(io.BytesIO(data), mmap=False)
                print(entry.name, len(data), {k: q.shape for k, q in f.variables.items()}, "sizes", np.ravel(f.variables["sizepara"][:])[::40], flush=True)
                shown = True
            eps, real, imag = key
            ratio = eps if eps > 1 else 1 / eps
            w = 0.5 * SHARE[np.argmin(abs(RATIO - ratio))] / SHARE.sum()
            part = table(data, functions)
            have = kinds.setdefault((real, imag), [0.0, *(np.zeros(q.shape) for q in part)])
            have[0] += w
            for h, q in zip(have[1:], part):
                h += w * q
            imags.add(imag)
    imag = np.array(sorted(imags))
    shape = (REAL.size, imag.size, X.size)
    weight, ext, sca, matrix = np.zeros(shape[:2]), np.zeros(shape), np.zeros(shape), np.zeros((*shape, 6, ANGLES.size), np.float32)
    for (real, im), (w, e, s, m) in kinds.items():
        i, j = np.argmin(abs(REAL - real)), np.searchsorted(imag, im)
        weight[i, j], ext[i, j], sca[i, j], matrix[i, j] = w, e / w, s / w, m / w
    print("share of the shapes found, by index:", weight.round(3), sep="\n")
    np.savez(sys.argv[1], real=REAL, imag=imag, x=X, angles=ANGLES, weight=weight, ext=ext, sca=sca, matrix=matrix)
