"""The full description of a day: AERONET's 22 sizes, refractive index and share of spheres made into optics."""

import aeronet
import numpy as np
import optics
import spheroids
import transfer

RADII = np.array([0.05, 0.065604, 0.086077, 0.112939, 0.148184, 0.194429, 0.255105, 0.334716, 0.439173, 0.576227, 0.756052, 0.991996, 1.301571, 1.707757, 2.240702, 2.939966, 3.857452, 5.06126, 6.640745, 8.713145, 11.432287, 15.0])
FINE = np.exp(np.arange(np.log(0.05), np.log(15.0) + 1e-9, 0.02))
BANDS = (440, 675, 870, 1020)


class Spheroids:
    def __init__(self, path):
        t = np.load(path)
        self.real, self.imag, self.lnx, self.angles = t["real"], t["imag"], np.log(t["x"]), t["angles"]
        self.ext, self.sca, self.matrix = t["ext"], t["sca"], t["matrix"]

    def __call__(self, wavelength_um, index, r, volume):
        """Extinction, scattering and scattering * six elements of dV/dlnr given at r (even steps of ln r)."""
        k = 2 * np.pi / wavelength_um
        lnx = np.log(k * r)
        # the weights of the table's sizes: linear in ln x
        j = np.clip(np.searchsorted(self.lnx, lnx) - 1, 0, self.lnx.size - 2)
        f = np.clip((lnx - self.lnx[j]) / (self.lnx[j + 1] - self.lnx[j]), 0, 1)
        w = volume * optics_steps(r) * k
        size = np.bincount(j, w * (1 - f), self.lnx.size) + np.bincount(j + 1, w * f, self.lnx.size)
        out = [0.0, 0.0, 0.0]
        for a, u in pair(self.real, index.real):
            for b, v in pair(self.imag, abs(index.imag)):
                for i, q in enumerate((self.ext, self.sca, self.matrix)):
                    out[i] = out[i] + u * v * np.tensordot(size, q[a, b], 1)
        return out


def no_spheroids(wavelength_um, index, r, volume):
    """For days of spheres alone."""
    return 0.0, 0.0, np.zeros((6, spheroids.ANGLES.size))


def optics_steps(r):
    d = np.gradient(np.log(r))
    d[[0, -1]] /= 2
    return d


def pair(grid, value):
    i = int(np.clip(np.searchsorted(grid, value) - 1, 0, grid.size - 2))
    f = float(np.clip((value - grid[i]) / (grid[i + 1] - grid[i]), 0, 1))
    return [(i, 1 - f), (i + 1, f)]


def sizes(row):
    """dV/dlnr on FINE, um3/um2, linear between the 22 points."""
    v = np.array([row[f"{r:.6f}"] for r in RADII])
    return np.interp(np.log(FINE), np.log(RADII), v)


def particles(row, table, wavelength_nm, share=None):
    """Extinction depth, scattering depth, and P11 P12 P33 P34 on the angles of spheroids.ANGLES (mean P11 = 1)."""
    lnw = np.log(wavelength_nm)
    real, imag = (np.array([row[f"Refractive_Index-{p}_Part[{b}nm]"] for b in BANDS]) for p in ("Real", "Imaginary"))
    index = complex(np.interp(lnw, np.log(BANDS), real), -np.exp(np.interp(lnw, np.log(BANDS), np.log(np.maximum(imag, 1e-5)))))
    v = sizes(row)
    um = wavelength_nm / 1000
    ball = row["Sphericity_Factor(%)"] / 100 if share is None else share
    e1, s1, p1 = optics.ensemble(um, index, FINE, v, spheroids.ANGLES)
    e2, s2, m = table(um, index, FINE, v)
    ext = ball * e1 + (1 - ball) * e2
    sca = ball * s1 + (1 - ball) * s2
    p = (ball * s1 * p1 + (1 - ball) * m[[0, 1, 3, 4]]) / sca
    return ext, sca, p


def phase(folder, site):
    """AERONET's own phase functions: {moment: {band: P11}}, and their angles from 0 to 180."""
    # the file of level 2 has holes from 104 to 140 degrees; that of level 1.5 is whole
    names, got = aeronet.rows(aeronet.fetch(folder, "phase15", "print_web_data_inv_v3", site, *aeronet.SPAN, product="PFN", AVG=10, ALM15=1))
    cols = {b: [i for i, n in enumerate(names) if n.endswith(f"[{b}nm]") and n[0].isdigit()] for b in BANDS}
    angles = np.array([float(names[i].split("[")[0]) for i in cols[440]])
    order = np.argsort(angles)
    return angles[order], {aeronet.moment(f): {b: np.array([aeronet.number(f[i]) for i in np.array(c)[order]]) for b, c in cols.items()} for f in got}
