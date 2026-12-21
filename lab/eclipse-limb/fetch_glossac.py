"""Fetch GloSSAC v2.24 for each pre-registered eclipse's month, through NASA's OPeNDAP, as plain text.

Inputs only: the stratospheric aerosol extinction at 386, 452, 525 and 1020 nm (with its standard deviation and flag)
on GloSSAC's 5° latitude by 0.5 km grid, and GloSSAC's tropopause height. The month's arrays (some 85 kB each) go to
lab/eclipse-limb/inputs/glossac/, kept, so that the model runs without a login (in CI). A manifest with every request
and the SHA-256 of every response goes to lab/eclipse-limb/inputs/glossac.json, so that anyone with an Earthdata login
gets the same bytes.

The Earthdata token is read from the environment variable CMR, or else from the repository's .env (CMR=...). It is
never printed or written anywhere.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/fetch_glossac.py
"""
import hashlib
import json
import os
import re
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = HERE / "inputs" / "glossac"
MANIFEST = HERE / "inputs" / "glossac.json"
URL = "https://opendap.earthdata.nasa.gov/collections/C4212794150-LARC_CLOUD/granules/GloSSAC_V2.24_NC4.nc"
DOI = "10.5067/GLOSSAC-L3-V2.24"
MONTHS = [199212, 200405, 200410, 200808, 201106, 201901]  # the cases in PREREGISTRATION.md
FIRST = 197901  # GloSSAC's first month: time index = months since then
NLAT, NALT, NWL = 32, 80, 4
VARIABLES = ["Glossac_Aerosol_Extinction_Coefficient", "Glossac_Aerosol_Extinction_Coefficient_Std",
             "Glossac_Aerosol_Extinction_Coefficient_Flag"]
NUMBER = re.compile(r"^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$")


def token():
    t = os.environ.get("CMR")
    if not t:
        env = ROOT / ".env"
        for line in env.read_text(encoding="utf-8").splitlines() if env.exists() else []:
            if line.startswith("CMR="):
                t = line[4:].strip().strip("\"'")
    if not t:
        raise SystemExit("no Earthdata token: set CMR, or CMR=... in the repository's .env")
    return t


def get(query, tok):
    url = URL + ".ascii?" + urllib.parse.quote(query, safe=",:")
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + tok})
    with urllib.request.urlopen(req, timeout=300) as r:
        body = r.read()
    return url, body


def numbers(cells):
    out = []
    for c in cells:
        c = c.strip()
        if not NUMBER.match(c):
            raise ValueError(f"not a number: {c[:40]!r}")
        out.append(float(c))
    return out


def parse_axes(text):
    axes = {}
    for line in text.splitlines():
        name, _, rest = line.partition(",")
        if name in ("lat", "alt", "wavelengths_glossac", "time"):
            axes[name] = numbers(rest.split(","))
    return axes


def parse_cube(text, var, lat, alt):
    """Rows 'var.var[var.time=T][var.lat=L][var.alt=A], v1, v2, v3, v4' into a (lat, alt, wavelength) array."""
    cube = np.full((NLAT, NALT, NWL), np.nan)
    pat = re.compile(re.escape(f"{var}.{var}") + r"\[[^\]]*time=(\d+)\]\[[^\]]*lat=([-\d.]+)\]\[[^\]]*alt=([-\d.]+)\]")
    li, ai, n = {v: i for i, v in enumerate(lat)}, {v: i for i, v in enumerate(alt)}, 0
    for line in text.splitlines():
        m = pat.match(line)
        if m:
            vals = numbers(line[m.end():].lstrip(",").split(","))
            cube[li[float(m.group(2))], ai[float(m.group(3))]] = vals
            n += 1
    if n != NLAT * NALT:
        raise ValueError(f"{var}: {n} rows, expected {NLAT * NALT}")
    return cube


def main():
    tok = token()
    DATA.mkdir(parents=True, exist_ok=True)
    MANIFEST.parent.mkdir(exist_ok=True)
    manifest = {"dataset": "GloSSAC v2.24", "doi": DOI, "opendap": URL, "fetched": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "requests": []}
    url, body = get("lat,alt,wavelengths_glossac,trp_hgt", tok)
    manifest["requests"].append({"what": "axes and tropopause", "url": url, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)})
    text = body.decode("ascii")
    axes = parse_axes(text)
    lat, alt, wl = axes["lat"], axes["alt"], axes["wavelengths_glossac"]
    assert (len(lat), len(alt), len(wl)) == (NLAT, NALT, NWL), (len(lat), len(alt), len(wl))
    trp = np.full((NLAT, 12), np.nan)
    for line in text.splitlines():
        m = re.match(r"trp_hgt\.trp_hgt\[trp_hgt\.lat=([-\d.]+)\]", line)
        if m:
            trp[lat.index(float(m.group(1)))] = numbers(line[m.end():].lstrip(",").split(","))
    assert np.isfinite(trp).all()
    for month in MONTHS:
        t = (month // 100 - FIRST // 100) * 12 + (month % 100 - 1)
        query = ",".join(f"{v}[{t}:{t}][0:{NLAT - 1}][0:{NALT - 1}][0:{NWL - 1}]" for v in VARIABLES)
        url, body = get(query, tok)
        text = body.decode("ascii")
        got = re.search(r"time=(\d+)\]", text)
        assert got and int(got.group(1)) == month, (month, got and got.group(1))
        cubes = {v: parse_cube(text, v, lat, alt) for v in VARIABLES}
        ext = cubes[VARIABLES[0]]
        np.savez_compressed(DATA / f"glossac_{month}.npz", lat=lat, alt=alt, wavelength_nm=wl, month=month,
                            extinction=ext, std=cubes[VARIABLES[1]], flag=cubes[VARIABLES[2]], tropopause_km=trp[:, month % 100 - 1])
        valid = ext > 0
        manifest["requests"].append({
            "what": f"extinction, std and flag for {month}", "url": url, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body),
            "valid_cells_per_wavelength": {f"{int(w)}": int(valid[..., i].sum()) for i, w in enumerate(wl)},
            "aod_525_global_mean_above_tropopause": float(np.nanmean(np.where(valid[..., 2], ext[..., 2], 0).sum(1) * 0.5)),
        })
        print(month, "ok", manifest["requests"][-1]["valid_cells_per_wavelength"])
    MANIFEST.write_text(json.dumps(manifest, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    main()
