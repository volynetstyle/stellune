"""The full description of a day: AERONET's 22 sizes, refractive index and share of spheres made into optics."""

import aeronet
import numpy as np
import optics
import spheroids
import transfer

RADII = np.array([0.05, 0.065604, 0.086077, 0.112939, 0.148184, 0.194429, 0.255105, 0.334716, 0.439173, 0.576227, 0.756052, 0.991996, 1.301571, 1.707757, 2.240702, 2.939966, 3.857452, 5.06126, 6.640745, 8.713145, 11.432287, 15.0])
FINE = np.exp(np.arange(np.log(0.05), np.log(15.0) + 1e-9, 0.02))
# AERONET's 22 sizes are triangles in ln r, the first and the last too: they reach a step beyond 0.05 and 15 um (amendment 9)
STEP = np.log(15.0 / 0.05) / 21
NODES = np.log(0.05) + STEP * np.arange(-1, 23)
TRIANGLES = np.exp(np.linspace(NODES[0], NODES[-1], 23 * 14 + 1))  # every node is a point, so sums are exact
BANDS = (440, 675, 870, 1020)


class Spheroids:
    def __init__(self, path):
        t = np.load(path)
        self.real, self.imag, self.lnx, self.angles = t["real"], t["imag"], np.log(t["x"]), t["angles"]
        self.ext, self.sca, self.matrix = t["ext"], t["sca"], t["matrix"]
        self.cubic = "cubic" in t.files  # hybrid.py: few indices, a cubic between them, in the root of the imaginary one

    def sizes(self, wavelength_um, r, volume):
        """What each size of the table counts for in dV/dlnr given at r (even steps of ln r); linear in ln x.
        Beyond the last size a volume's cross-section falls as 1 / x and the angles are those of the last size."""
        k = 2 * np.pi / wavelength_um
        lnx = np.log(k * r)
        j = np.clip(np.searchsorted(self.lnx, lnx) - 1, 0, self.lnx.size - 2)
        f = np.clip((lnx - self.lnx[j]) / (self.lnx[j + 1] - self.lnx[j]), 0, 1)
        w = volume * optics_steps(r) * k * np.exp(np.minimum(self.lnx[-1] - lnx, 0))
        return np.bincount(j, w * (1 - f), self.lnx.size) + np.bincount(j + 1, w * f, self.lnx.size)

    def nodes(self, index):
        """The table's indices around this one: [(real, imaginary, weight)]."""
        if self.cubic:
            reals, imags = four(self.real, index.real), four(np.sqrt(self.imag), np.sqrt(abs(index.imag)))
        else:
            reals, imags = pair(self.real, index.real), pair(self.imag, abs(index.imag))
        return [(a, b, u * v) for a, u in reals for b, v in imags]

    def __call__(self, wavelength_um, index, r, volume):
        """Extinction, scattering and scattering * six elements of dV/dlnr given at r (even steps of ln r)."""
        size = self.sizes(wavelength_um, r, volume)
        out = [0.0, 0.0, 0.0]
        for a, b, w in self.nodes(index):
            for i, q in enumerate((self.ext, self.sca, self.matrix)):
                out[i] = out[i] + w * np.tensordot(size, q[a, b], 1)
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


def four(grid, value):
    """The weights of a cubic through the four nearest nodes; the end nodes' values beyond them."""
    value = np.clip(value, grid[0], grid[-1])
    i = int(np.clip(np.searchsorted(grid, value) - 2, 0, grid.size - 4))
    g = grid[i : i + 4]
    return [(i + a, float(np.prod([(value - g[b]) / (g[a] - g[b]) for b in range(4) if b != a]))) for a in range(4)]


def sizes(row):
    """dV/dlnr on TRIANGLES, um3/um2: linear between the 22 points, and to nothing one step beyond the first and the last."""
    v = np.array([row[f"{r:.6f}"] for r in RADII])
    return np.interp(np.log(TRIANGLES), NODES, np.concatenate([[0.0], v, [0.0]]))


def particles(row, table, wavelength_nm, share=None):
    """Extinction depth, scattering depth, and P11 P12 P33 P34 on the angles of spheroids.ANGLES (mean P11 = 1)."""
    lnw = np.log(wavelength_nm)
    real, imag = (np.array([row[f"Refractive_Index-{p}_Part[{b}nm]"] for b in BANDS]) for p in ("Real", "Imaginary"))
    index = complex(np.interp(lnw, np.log(BANDS), real), -np.exp(np.interp(lnw, np.log(BANDS), np.log(np.maximum(imag, 1e-5)))))
    v = sizes(row)
    um = wavelength_nm / 1000
    ball = row["Sphericity_Factor(%)"] / 100 if share is None else share
    e1, s1, p1 = optics.ensemble(um, index, TRIANGLES, v.copy(), spheroids.ANGLES)
    e2, s2, m = table(um, index, TRIANGLES, v)
    ext = ball * e1 + (1 - ball) * e2
    sca = ball * s1 + (1 - ball) * s2
    p = (ball * s1 * p1 + (1 - ball) * m[[0, 1, 3, 4]]) / sca
    if "own" in row and share is None:
        return as_published(row, wavelength_nm, ext, sca / ext, p)
    return ext, sca, p


def rows(folder, site):
    """aeronet.full with AERONET's own phase functions, and how far ours are from them (amendment 2)."""
    angles, own = phase(folder, site)
    out = aeronet.full(folder, site)
    for t, r in out.items():
        if t in own and all(np.isfinite(q).all() for q in own[t].values()):
            r["own"] = angles, own[t]
    return out


def as_published(row, nm, ext, albedo, p):
    """Phase function and albedo as AERONET gives them at its four bands. Our optics only carry them to other wavelengths and angles
    (the ratio to ours is a line in ln of the wavelength) and give the polarisation, whose degree is left as it is."""
    table = row["table"]
    i, f = band(nm)
    ratio, step = (np.array([table[k][q] for k in BANDS]) for q in (0, 1))
    change = np.exp(np.interp(spheroids.ANGLES, row["own"][0], ratio[i] * (1 - f) + ratio[i + 1] * f))
    q = p * change
    mu = np.cos(np.radians(spheroids.ANGLES))
    q /= np.trapezoid(q[0], mu) / np.trapezoid(p[0], mu)
    return ext, ext * np.clip(albedo + step[i] * (1 - f) + step[i + 1] * f, 0, 1), q


def band(nm):
    x = np.interp(np.log(nm), np.log(BANDS), np.arange(len(BANDS)))
    i = min(int(x), len(BANDS) - 2)
    return i, x - i


def measure(row, table):
    """Our optics against AERONET's at its four bands: ln of the ratio of phase functions, difference of albedo."""
    if "own" not in row:
        return row
    bare = {k: v for k, v in row.items() if k != "own"}
    angles, own = row["own"]
    out = {}
    for b in BANDS:
        ext, sca, p = particles(bare, table, b)
        out[b] = np.log(own[b]) - np.interp(angles, spheroids.ANGLES, np.log(p[0])), row[f"Single_Scattering_Albedo[{b}nm]"] - sca / ext
    return row | {"table": out}


def phase(folder, site):
    """AERONET's own phase functions: {moment: {band: P11}}, and their angles from 0 to 180."""
    # the file of level 2 has holes from 104 to 140 degrees; that of level 1.5 is whole
    names, got = aeronet.rows(aeronet.fetch(folder, "phase15", "print_web_data_inv_v3", site, *aeronet.SPAN, product="PFN", AVG=10, ALM15=1))
    cols = {b: [i for i, n in enumerate(names) if n.endswith(f"[{b}nm]") and n[0].isdigit()] for b in BANDS}
    angles = np.array([float(names[i].split("[")[0]) for i in cols[440]])
    order = np.argsort(angles)
    return angles[order], {aeronet.moment(f): {b: np.array([aeronet.number(f[i]) for i in np.array(c)[order]]) for b, c in cols.items()} for f in got}


def depth(row, tau, table, nm):
    """The depth of a day at any wavelength: the direct Sun's three, and between and beyond them the retrieval's own curve."""
    seen = np.array([440, 675, 870])
    own = np.array([particles(row, table, w)[0] for w in seen])
    return particles(row, table, nm)[0] * np.exp(np.interp(np.log(nm), np.log(seen), np.log(np.maximum(tau, 1e-4) / own)))
