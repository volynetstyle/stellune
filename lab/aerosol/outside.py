"""What no form may change: the Sun, the air and its gases. Given to every form alike.

usage: outside.py <tsis1_hsrs_p1nm.csv> <ozone .dat> <NO2 .txt>      writes outside.csv
"""

import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
WIDTH = 10.0  # nm, full width at half height of AERONET's filters
DOBSON = 2.6867e16  # molecules / cm2


def make(sun, ozone, no2):
    nm = np.arange(375.0, 896.0)
    s = np.genfromtxt(sun, delimiter=",", skip_header=1)[:, :2]
    # columns of Serdyuchenko & Gorshelev: wavelength, then 293 K down to 193 K in steps of 10
    o = np.genfromtxt(ozone, skip_header=45, invalid_raise=False)
    o = o[np.isfinite(o[:, 0]) & (o[:, 0] > 370) & (o[:, 0] < 900)][:, [0, 7]]  # 233 K
    n = np.genfromtxt(no2)[:, :2]

    def seen(q, weight=None):
        out = []
        for c in nm:
            m = np.abs(q[:, 0] - c) < 2 * WIDTH
            if m.sum() < 9:
                out.append(0.0)
                continue
            w = np.exp(-4 * np.log(2) * ((q[m, 0] - c) / WIDTH) ** 2) * np.gradient(q[m, 0])
            out.append(np.sum(w * q[m, 1]) / np.sum(w))
        return np.array(out)

    np.savetxt(HERE / "outside.csv", np.c_[nm, seen(s), seen(o), seen(n)], fmt=["%.0f", "%.5f", "%.4e", "%.4e"], delimiter=",", header="nm,sun W/m2/nm (TSIS-1 HSRS),O3 cm2 233 K (Serdyuchenko 2014),NO2 cm2 294 K (Vandaele 1998); all through a Gauss of 10 nm")


def table():
    return np.loadtxt(HERE / "outside.csv", delimiter=",").T


def sun(nm, day=None):
    """W/m2/nm at the top, for the Earth's distance on that day of the year."""
    t = table()
    e = np.interp(nm, t[0], t[1])
    if day is None:
        return e
    g = 2 * np.pi * (day - 1) / 365.25
    return e * (1.000110 + 0.034221 * np.cos(g) + 0.001280 * np.sin(g) + 0.000719 * np.cos(2 * g) + 0.000077 * np.sin(2 * g))


def gases(nm, ozone_du, no2_du):
    t = table()
    return DOBSON * (ozone_du * np.interp(nm, t[0], t[2]) + no2_du * np.interp(nm, t[0], t[3]))


def air(nm, elevation_m):
    """Rayleigh depth: Bodhaine 1999, equation 30, 1013.25 hPa at the sea."""
    l = np.asarray(nm) / 1000.0
    tau = 0.0021520 * (1.0455996 - 341.29061 * l**-2 - 0.90230850 * l**2) / (1 + 0.0027059889 * l**-2 - 85.968563 * l**2)
    return tau * np.exp(-elevation_m / 8000.0)


if __name__ == "__main__":
    make(*sys.argv[1:4])
