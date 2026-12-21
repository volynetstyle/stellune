"""M3, step 1: find Clementine UVVIS images of the Moon near opposition, from the EDR volumes' image indexes only.

Reads each volume's index/imgindx.lbl (the columns' bytes) and index/imgindx.tab, keeps UVVIS frames of the Moon
whose centre phase angle is below 6° (the camera's 5.6° × 4.2° field can hold the zero-phase point several degrees
from the centre), and writes their geometry. No pixel is read. Runs in CI (.github/workflows/lab.yml, job
`clem-index`): 176 tables of about 18 MB.

Writes inputs/clementine_low_phase.csv and inputs/clementine_index.json (per volume: URL, bytes, SHA-256, rows).

Run:  python -I lab/moon-opposition/clem_index.py [--volumes 3]   (--volumes: the first n, for a quick check)
"""
import csv
import hashlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "inputs"
BASE = "https://pds.nasa.gov/data/clem1-l_e_y-a_b_u_h_l_n-2-edr-v1.0/"
PHASE_MAX = 6.0
COLUMNS = ("VOLUME_ID", "REVOLUTION_NUMBER", "INSTRUMENT_ID", "FILTER_NAME", "START_TIME", "EXPOSURE_DURATION",
           "GAIN_MODE_ID", "OFFSET_MODE_ID", "MEAN", "MAXIMUM", "FILE_NAME", "PATH_NAME", "TARGET_NAME",
           "CENTER_LATITUDE", "CENTER_LONGITUDE", "HORIZONTAL_PIXEL_SCALE", "SPACECRAFT_ALTITUDE",
           "SUB_SPACECRAFT_LATITUDE", "SUB_SPACECRAFT_LONGITUDE", "SUB_SOLAR_LATITUDE", "SUB_SOLAR_LONGITUDE",
           "INCIDENCE_ANGLE", "EMISSION_ANGLE", "PHASE_ANGLE", "LINES", "SAMPLES")


def get(url: str) -> bytes:
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=300) as r:
                return r.read()
        except OSError as e:
            print(f"  retry {attempt + 1}: {url}: {e}", flush=True)
            time.sleep(15 * (attempt + 1))
    raise RuntimeError(url)


def layout(label: str) -> dict:
    """NAME → (start, bytes) from a PDS3 table label (1-based start bytes)."""
    cols = {}
    for block in re.findall(r"OBJECT\s*=\s*COLUMN(.*?)END_OBJECT\s*=\s*COLUMN", label, re.S):
        name = re.search(r"\bNAME\s*=\s*(\w+)", block).group(1)
        start = int(re.search(r"\bSTART_BYTE\s*=\s*(\d+)", block).group(1))
        size = int(re.search(r"\bBYTES\s*=\s*(\d+)", block).group(1))
        cols[name] = (start, size)
    return cols


def volumes() -> list[str]:
    page = get(BASE).decode("latin-1")
    return sorted(set(re.findall(r'href="(cl_\d{4})/"', page)))


def main():
    n = int(sys.argv[sys.argv.index("--volumes") + 1]) if "--volumes" in sys.argv else None
    vols = volumes()[:n]
    OUT.mkdir(parents=True, exist_ok=True)
    rows, manifest, t0 = [], [], time.time()
    for v in vols:
        label = get(f"{BASE}{v}/index/imgindx.lbl").decode("latin-1")
        cols = layout(label)
        missing = [c for c in COLUMNS if c not in cols]
        assert not missing, (v, missing)
        raw = get(f"{BASE}{v}/index/imgindx.tab")
        lines = raw.decode("latin-1").splitlines()
        kept = 0
        for line in lines:
            if len(line) < 800:
                continue
            f = {c: line[cols[c][0] - 1: cols[c][0] - 1 + cols[c][1]].strip().strip('"').strip() for c in COLUMNS}
            if f["INSTRUMENT_ID"] != "UVVIS" or f["TARGET_NAME"] != "MOON":
                continue
            try:
                phase = float(f["PHASE_ANGLE"])
            except ValueError:
                continue
            if 0.0 <= phase < PHASE_MAX:
                rows.append(f)
                kept += 1
        manifest.append(dict(volume=v, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(), rows=len(lines),
                             kept=kept))
        print(f"{time.time() - t0:6.0f} s  {v}: {len(lines)} rows, {kept} low-phase UVVIS frames", flush=True)
    with open(OUT / "clementine_low_phase.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(COLUMNS))
        w.writeheader()
        w.writerows(rows)
    (OUT / "clementine_index.json").write_text(json.dumps(dict(base=BASE, phase_max=PHASE_MAX, volumes=manifest,
                                                               frames=len(rows), seconds=time.time() - t0),
                                                          indent=1), encoding="utf-8")
    print(f"{len(rows)} frames", flush=True)


if __name__ == "__main__":
    main()
