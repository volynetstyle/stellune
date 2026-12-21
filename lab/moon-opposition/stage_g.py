"""M3 stage G: geometry only, no DN (PREREGISTRATION.md and its amendment before stage G).

For one EDR volume: the short-exposure UVVIS frames in filters A and B below 6° centre phase, from the committed
catalogue (inputs/clementine_low_phase.csv). Each frame goes through ISIS:
    clem2isis -> spiceinit shape=ellipsoid -> phocube (phase, emission, incidence, latitude, longitude)
The geometry cube is read here and binned to 8 x 8 blocks inside the 10-pixel margin; the frame's DN are never read.
Blocks whose mean phase is below 6° are kept.

Run in CI (lab.yml, job stage-g, one volume per matrix entry):
    python -I lab/moon-opposition/stage_g.py CL_0027        -> out/g/CL_0027.npz, out/g/CL_0027.json
"""
import csv
import json
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
CATALOGUE = HERE / "inputs" / "clementine_low_phase.csv"
WORK, OUT = HERE / "data" / "g", HERE / "out" / "g"
BASE = "https://pds.nasa.gov/data/clem1-l_e_y-a_b_u_h_l_n-2-edr-v1.0"
FILTERS = ("A", "B")  # 415 and 750 nm
SHORT = "2"  # OFFSET_MODE_ID of the short-exposure series (amendment before stage G)
MAX_PHASE = 6.0
LINES, SAMPLES = 288, 384
EDGE, BLOCK = 10, 8
ROWS, COLS = (LINES - 2 * EDGE) // BLOCK, (SAMPLES - 2 * EDGE) // BLOCK  # 33 x 45; 4 lines, 4 samples unused
BANDS = {"Phase Angle": "phase", "Emission Angle": "emi", "Incidence Angle": "inc",
         "Latitude": "lat", "Longitude": "lon"}


def frames(volume):
    rows = [r for r in csv.DictReader(CATALOGUE.open())
            if r["VOLUME_ID"] == volume and r["FILTER_NAME"] in FILTERS and r["OFFSET_MODE_ID"] == SHORT
            and float(r["PHASE_ANGLE"]) < MAX_PHASE]
    return sorted(rows, key=lambda r: r["START_TIME"])


def fetch(url, path):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                path.write_bytes(r.read())
            return
        except OSError:
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))


def isis(*args):
    p = subprocess.run(args, capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(f"{args[0]}: {(p.stderr or p.stdout).strip()[-400:]}")
    return p.stdout


def pvl(text, key):
    m = re.search(rf"^\s*{key}\s*=\s*(.+?)\s*$", text, re.M)
    if not m:
        raise KeyError(key)
    return m.group(1)


def read_cube(path):
    """An ISIS cube's bands by name (float64, special pixels as NaN). Tile or BandSequential, Real or scaled."""
    raw = path.read_bytes()
    start = int(pvl(raw[:262144].decode("latin-1"), "StartByte")) - 1  # the first StartByte is the Core's
    label = raw[:start].decode("latin-1")
    ns, nl, nb = (int(pvl(label, k)) for k in ("Samples", "Lines", "Bands"))
    fmt, typ, order = pvl(label, "Format"), pvl(label, "Type"), pvl(label, "ByteOrder")
    assert typ == "Real", typ
    dt = np.dtype("<f4" if order.lower().startswith("lsb") else ">f4")
    if fmt == "Tile":
        ts, tl = int(pvl(label, "TileSamples")), int(pvl(label, "TileLines"))
        nts, ntl = -(-ns // ts), -(-nl // tl)
        a = np.frombuffer(raw, dt, nb * ntl * nts * tl * ts, start).reshape(nb, ntl, nts, tl, ts)
        a = a.transpose(0, 1, 3, 2, 4).reshape(nb, ntl * tl, nts * ts)[:, :nl, :ns]
    else:
        assert fmt == "BandSequential", fmt
        a = np.frombuffer(raw, dt, nb * nl * ns, start).reshape(nb, nl, ns)
    a = a.astype(np.float64)
    a[~np.isfinite(a) | (np.abs(a) > 1e37)] = np.nan  # ISIS special pixels sit at ±3.4e38
    names = re.search(r"Group\s*=\s*BandBin.*?Name\s*=\s*\((.*?)\)", label, re.S)
    names = [n.strip().strip('"') for n in re.sub(r"-\s*\n\s*", "", names.group(1)).replace("\n", " ").split(",")]
    names = [re.sub(r"\s+", " ", n) for n in names]
    assert len(names) == nb, names
    return {BANDS[n]: a[k] for k, n in enumerate(names) if n in BANDS}


def blocks(geo):
    assert all(v.shape == (LINES, SAMPLES) for v in geo.values()), {k: v.shape for k, v in geo.items()}
    inner = (slice(EDGE, EDGE + ROWS * BLOCK), slice(EDGE, EDGE + COLS * BLOCK))
    tiles = {k: v[inner].reshape(ROWS, BLOCK, COLS, BLOCK).transpose(0, 2, 1, 3).reshape(ROWS, COLS, -1)
             for k, v in geo.items()}
    valid = np.all([np.isfinite(t) for t in tiles.values()], axis=0)
    n = valid.sum(-1)
    ref = np.nanmedian(geo["lon"][inner])
    tiles["lon"] = (tiles["lon"] - ref + 180) % 360 - 180  # unwrapped about the frame before averaging
    out = {k: np.where(n > 0, np.where(valid, t, 0).sum(-1) / np.maximum(n, 1), np.nan) for k, t in tiles.items()}
    out["lon"] = (out["lon"] + ref) % 360
    out["n"] = n
    return out


def main(volume):
    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    todo = frames(volume)
    print(f"{volume}: {len(todo)} frames", flush=True)
    meta, failures, cols = [], [], {k: [] for k in ("frame", "row", "col", "n", "lat", "lon", "inc", "emi", "phase")}
    kernel_sets = {}
    rr, cc = np.meshgrid(np.arange(ROWS), np.arange(COLS), indexing="ij")
    t0 = time.time()
    for k, r in enumerate(todo):
        name = r["FILE_NAME"].lower()
        url = f"{BASE}/{r['VOLUME_ID'].lower()}/{(r['PATH_NAME'] + r['FILE_NAME']).lower()}"
        stem = WORK / name.split(".")[0]
        edr, cub, geo = WORK / name, stem.with_suffix(".cub"), stem.with_suffix(".geo.cub")
        try:
            fetch(url, edr)
            isis("clem2isis", f"from={edr}", f"to={cub}")
            # SPICE from the ISIS data area only (no web service), recorded per frame
            kernels = isis("spiceinit", f"from={cub}", "shape=ellipsoid", "web=false")
            kernels = "\n".join(line.rstrip() for line in kernels.splitlines()
                                if re.match(r"\s+(\w+\s+=|\$|\()", line))
            isis("phocube", f"from={cub}", f"to={geo}", "phase=true", "emission=true", "incidence=true",
                 "latitude=true", "longitude=true", "dn=false")
            b = blocks(read_cube(geo))
        except Exception as e:  # recorded, never silently: the frame is out, with its reason
            failures.append(dict(name=r["FILE_NAME"], error=str(e)[-400:]))
            print(f"  FAILED {r['FILE_NAME']}: {str(e)[-200:]}", flush=True)
            continue
        finally:
            for p in (edr, cub, geo):
                p.unlink(missing_ok=True)
        kernel_sets[kernels] = kernel_sets.get(kernels, 0) + 1
        keep = (b["n"] > 0) & (b["phase"] < MAX_PHASE)
        fi = len(meta)
        meta.append({key: r[key] for key in ("VOLUME_ID", "FILE_NAME", "FILTER_NAME", "START_TIME",
                                               "EXPOSURE_DURATION", "OFFSET_MODE_ID", "PHASE_ANGLE",
                                               "SUB_SOLAR_LATITUDE", "SUB_SOLAR_LONGITUDE",
                                               "CENTER_LATITUDE", "CENTER_LONGITUDE")}
                    | dict(blocks_kept=int(keep.sum()), phase_min=float(np.nanmin(b["phase"])),
                           phase_max=float(np.nanmax(b["phase"]))))
        cols["frame"].append(np.full(keep.sum(), fi))
        cols["row"].append(rr[keep])
        cols["col"].append(cc[keep])
        for key in ("n", "lat", "lon", "inc", "emi", "phase"):
            cols[key].append(b[key][keep])
        if k % 10 == 0:
            print(f"  {k + 1}/{len(todo)} {r['FILE_NAME']} phase {meta[-1]['phase_min']:.2f}-"
                  f"{meta[-1]['phase_max']:.2f}, {meta[-1]['blocks_kept']} blocks, {time.time() - t0:.0f} s",
                  flush=True)
    dtypes = dict(frame=np.int32, row=np.uint8, col=np.uint8, n=np.uint8)
    arrays = {k: np.concatenate(v).astype(dtypes.get(k, np.float32)) if v else np.zeros(0, dtypes.get(k, np.float32))
              for k, v in cols.items()}
    np.savez_compressed(OUT / f"{volume}.npz", **arrays)
    (OUT / f"{volume}.json").write_text(json.dumps(dict(volume=volume, frames=meta, failures=failures,
                                                        blocks=int(arrays["frame"].size),
                                                        kernel_sets=kernel_sets), indent=1))
    print(f"{volume}: {len(meta)} frames, {len(failures)} failed, {arrays['frame'].size} blocks, "
          f"{time.time() - t0:.0f} s")
    if failures and len(failures) > 0.05 * len(todo):
        sys.exit(f"{len(failures)} of {len(todo)} frames failed")


if __name__ == "__main__":
    main(sys.argv[1])
