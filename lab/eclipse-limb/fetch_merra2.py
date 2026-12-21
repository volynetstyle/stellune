"""Fetch MERRA-2 at the terminator points of each eclipse case (inputs/geometry.json), through NASA's OPeNDAP.

As PREREGISTRATION.md fixes:
- M2I3NVASM (3-hourly, 72 levels): T, PL, H, O3 and DELP in the column under each terminator point, at the nearest
  3-hourly time.
- M2T1NXAER (hourly): TOTEXTTAU and TOTANGSTR at the same points, in the hour that holds the case's time.

The server spends some 8–15 s opening a file for any request, whatever its size, so the profiles go one column per
request, six at a time, and the 2D aerosol one global field per moment. Every response is cached in
lab/eclipse-limb/data/merra2/raw/ (ignored by git), so a run resumes where it stopped. The columns under the 72 points
of each moment go to lab/eclipse-limb/inputs/merra2/ (some 95 kB a moment, kept), so that the model runs without a
login (in CI). The manifest (inputs/merra2.json, kept) records every request and its response's SHA-256.

The Earthdata token is read from CMR, in the environment or the repository's .env, and never printed.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/fetch_merra2.py      (about 20 minutes: network, not CPU)
"""
import hashlib
import json
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_glossac import NUMBER, token  # noqa: E402

HERE = Path(__file__).resolve().parent
DATA = HERE / "inputs" / "merra2"
RAW = HERE / "data" / "merra2" / "raw"
MANIFEST = HERE / "inputs" / "merra2.json"
CMR = "https://cmr.earthdata.nasa.gov/search"
ASM, AER = "M2I3NVASM", "M2T1NXAER"
ASM_VARS = ["T", "PL", "H", "O3", "DELP"]
AER_VARS = ["TOTEXTTAU", "TOTANGSTR"]
G = 9.80665
DU_KG_M2 = 2.1415e-5  # one Dobson unit of ozone, kg m^-2


def events():
    """(label, UTC, terminator points) for every moment the cases need."""
    g = json.loads((HERE / "inputs" / "geometry.json").read_text(encoding="utf-8"))["cases"]
    out = []
    for side in ("W", "E"):
        for when, at in g[f"2011-06-15 {side}"]["at"].items():
            out.append((f"2011-06-15 {side} {when}", at["utc"], at["terminator"]))
    out.append(("2008-08-16 umbra", g["2008-08-16"]["umbra"]["utc"], g["2008-08-16"]["umbra"]["terminator"]))
    out.append(("2008-08-16 penumbra", g["2008-08-16"]["penumbra"]["utc"], g["2008-08-16"]["penumbra"]["terminator"]))
    out.append(("2019-01-21", g["2019-01-21"]["utc"], g["2019-01-21"]["terminator"]))
    return out


def opendap_url(short_name, day, tok):
    q = urllib.parse.urlencode({"short_name": short_name, "provider": "GES_DISC", "page_size": 5,
                                "temporal": f"{day}T00:00:00Z,{day}T23:59:59Z"})
    with urllib.request.urlopen(f"{CMR}/granules.json?{q}", timeout=60) as r:
        entries = json.load(r)["feed"]["entry"]
    links = [l["href"] for e in entries for l in e["links"] if l["href"].startswith("https://opendap.earthdata.nasa.gov/")]
    if len(links) != 1:
        raise RuntimeError(f"{short_name} {day}: {len(links)} OPeNDAP granules")
    return links[0]


def fetch(url, tok):
    """The response for url, from the cache or the server (three tries)."""
    key = hashlib.sha256(url.encode()).hexdigest()[:32]
    path = RAW / f"{key}.txt"
    if path.exists():
        body = path.read_bytes()
    else:
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={"Authorization": "Bearer " + tok})
                with urllib.request.urlopen(req, timeout=600) as r:
                    body = r.read()
                break
            except Exception:
                if attempt == 2:
                    raise
        if not body.startswith(b"Dataset:"):
            raise RuntimeError(f"not an OPeNDAP ASCII response: {url}")
        path.write_bytes(body)
    return url, hashlib.sha256(body).hexdigest(), body.decode("ascii")


def ascii_url(base, names, box):
    return base + ".ascii?" + urllib.parse.quote(",".join(n + box for n in names), safe=",:")


def column(text, var):
    """The 72 values of one variable in a one-column response, ordered by level (top of the model first)."""
    vals = {}
    pat = re.compile(re.escape(f"{var}.{var}") + r"\[[^\]]*\]\[[^\]]*lev=(\d+)\]")
    for line in text.splitlines():
        m = pat.match(line)
        if m:
            cell = line.rsplit(",", 1)[1].strip()
            assert NUMBER.match(cell), cell[:40]
            vals[int(m.group(1))] = float(cell)
    assert sorted(vals) == list(range(1, 73)), (var, len(vals))
    return np.array([vals[k] for k in range(1, 73)])


def field(text, var):
    """A (361, 576) global field from its rows."""
    rows = {}
    pat = re.compile(re.escape(f"{var}.{var}") + r"\[[^\]]*\]\[[^\]]*lat=([^\]]+)\]")  # the equator: -1.8e-13
    for line in text.splitlines():
        m = pat.match(line)
        if m:
            cells = [c.strip() for c in line[m.end():].lstrip(",").split(",")]
            assert all(NUMBER.match(c) for c in cells)
            assert NUMBER.match(m.group(1)), m.group(1)
            rows[float(m.group(1))] = [float(c) for c in cells]
    lat = sorted(rows)
    assert len(lat) == 361 and all(len(rows[k]) == 576 for k in lat), len(lat)
    return np.array([rows[k] for k in lat])


def main():
    tok = token()
    RAW.mkdir(parents=True, exist_ok=True)
    DATA.mkdir(parents=True, exist_ok=True)
    MANIFEST.parent.mkdir(exist_ok=True)
    manifest = {"dataset": "MERRA-2 (GMAO), M2I3NVASM and M2T1NXAER v5.12.4, through GES DISC OPeNDAP",
                "fetched": datetime.now(timezone.utc).isoformat(timespec="seconds"), "events": []}
    granules = {}
    pool = ThreadPoolExecutor(6)
    for label, utc, ring in events():
        t = datetime.fromisoformat(utc.replace("Z", "+00:00"))
        hours = t.hour + t.minute / 60 + t.second / 3600
        k3 = int(round(hours / 3))
        if k3 == 8:  # past 22:30: 00:00 of the next day
            k3, asm_day = 0, (t + timedelta(days=1)).date().isoformat()
        else:
            asm_day = t.date().isoformat()
        k1, aer_day = int(hours), t.date().isoformat()
        for sn, day in ((ASM, asm_day), (AER, aer_day)):
            if (sn, day) not in granules:
                granules[(sn, day)] = opendap_url(sn, day, tok)
        cells = [(int(round((p["lat_deg"] + 90) / 0.5)), int(round((p["lon_deg"] + 180) / 0.625)) % 576) for p in ring]
        urls = [ascii_url(granules[(ASM, asm_day)], ASM_VARS, f"[{k3}:{k3}][0:71][{j}:{j}][{i}:{i}]") for j, i in cells]
        cols = list(pool.map(lambda u: fetch(u, tok), urls))
        aer_url, aer_sha, aer_text = fetch(ascii_url(granules[(AER, aer_day)], AER_VARS, f"[{k1}:{k1}][0:360][0:575]"), tok)
        aod, ang = field(aer_text, "TOTEXTTAU"), field(aer_text, "TOTANGSTR")
        prof = {v: np.array([column(text, v) for _, _, text in cols]) for v in ASM_VARS}
        jj, ii = np.array(cells).T
        name = re.sub(r"[^0-9A-Za-z]+", "_", label).strip("_")
        np.savez_compressed(DATA / f"{name}.npz", pa_deg=[p["pa_deg"] for p in ring],
                            lat_deg=[p["lat_deg"] for p in ring], lon_deg=[p["lon_deg"] for p in ring],
                            grid_lat=-90 + 0.5 * jj, grid_lon=-180 + 0.625 * ii, asm_hour=3 * k3, aer_hour=k1,
                            aod550=aod[jj, ii], angstrom=ang[jj, ii], **prof)
        ozone_du = (prof["O3"] * prof["DELP"] / G).sum(1) / DU_KG_M2
        top = prof["H"][:, 0]
        checks = {"surface_T_K": [float(prof["T"][:, -1].min()), float(prof["T"][:, -1].max())],
                  "coldest_T_below_30km_K": [float(np.where(prof["H"] < 30e3, prof["T"], np.inf).min(1).min()),
                                             float(np.where(prof["H"] < 30e3, prof["T"], np.inf).min(1).max())],
                  "total_ozone_DU": [float(ozone_du.min()), float(ozone_du.max())],
                  "model_top_km": float(top.min() / 1e3),
                  "aod550": [float(aod[jj, ii].min()), float(aod[jj, ii].max())]}
        manifest["events"].append({"label": label, "utc": utc, "asm": {"day": asm_day, "hour": 3 * k3},
                                   "aer": {"day": aer_day, "hour": k1, "url": aer_url, "sha256": aer_sha},
                                   "columns": [{"url": u, "sha256": s} for u, s, _ in cols], "checks": checks})
        print(label, json.dumps(checks), flush=True)
    MANIFEST.write_text(json.dumps(manifest, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    main()
