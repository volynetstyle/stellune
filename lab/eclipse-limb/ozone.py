"""Ozone absorption cross-sections at any wavelength, from the renderer's own source.

Serdyuchenko, Gorshelev, Weber, Chehade & Burrows (2014), doi:10.5194/amt-7-625-2014, the table on Zenodo
(doi:10.5281/zenodo.5793206, SerdyuchenkoGorshelev5digits_latest.dat). The renderer's band means
(tools/build-spectral.mts) come from its 233 K column; this reads the same column. The witness: the 16 band means
here equal the renderer's constants.

Fetch:  curl -L -o lab/eclipse-limb/data/ozone/SerdyuchenkoGorshelev5digits_latest.dat \\
          https://zenodo.org/api/records/5793207/files/SerdyuchenkoGorshelev5digits_latest.dat/content
Run:    lab/.venv/Scripts/python -I lab/eclipse-limb/ozone.py      (the witness)
"""
import hashlib
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
FILE = HERE / "data" / "ozone" / "SerdyuchenkoGorshelev5digits_latest.dat"
SHA256 = "b5001c303b8cd74e92b906e443f30b7141432d9f5ff2071e248351f77db51fdb"  # Zenodo's MD5 c2b00d277776d5388a66cdc463cd6b2e
COLUMN_233K = 7  # zero-based: wavelength, then 293, 283, 273, 263, 253, 243, 233 K


@lru_cache(maxsize=1)
def table():
    raw = FILE.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise SystemExit(f"{FILE.name}: not the table this was written for")
    rows = []
    for line in raw.decode("ascii").splitlines():
        cells = line.split()
        if len(cells) >= 12:
            try:
                rows.append([float(cells[0]), float(cells[COLUMN_233K])])
            except ValueError:
                continue  # a header line
    a = np.array(rows)
    return a[:, 0], a[:, 1] * 1e-4  # vacuum nm, m²


def band_mean(lo_nm, hi_nm):
    """The mean cross-section over [lo, hi) on the table's 0.01 nm grid, m²."""
    nm, sigma = table()
    m = (nm >= lo_nm) & (nm < hi_nm)
    return float(sigma[m].mean())


if __name__ == "__main__":
    sys.path.insert(0, str(HERE.parent / "moon-colour"))
    import stellune as st

    width = st.BAND_WIDTH_NM
    ours = np.array([band_mean(c - width / 2, c + width / 2) for c in st.BAND_CENTRE_NM])
    ratio = ours / st.OZONE_CROSS_SECTION
    print("renderer's 16 band means reproduced to", f"{np.abs(ratio - 1).max():.2e}")
    assert np.abs(ratio - 1).max() < 1e-3, "not the renderer's table"
    for nm in (503.0, 677.0, 867.0):
        print(f"{nm:.0f} nm +-5 nm: {band_mean(nm - 5, nm + 5):.4e} m^2")
