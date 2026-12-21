"""Reduce the LROC WAC near-side mosaics to small grids (step 1 of PREREGISTRATION.md). Runs in CI (.github/workflows/lab.yml).

Each tile is streamed to data/wac/ with its SHA-256, read through its PDS4 label (offset, shape, upper-left corner,
pixel scale, missing constant), binned and deleted. Nothing is fitted; the grids are plain block means of I/F.

Writes inputs/wac/:
    mdrhap_0p5.npz   MDRHAP, 7 bands, 0.5° cells, lat −70…70, lon −90…90 (edges on multiples of 0.5°)
    emp_0p5.npz      WAC_EMP 64 px/deg, the same cells within 60° N–60° S
    manifest.json    every file read: URL, bytes, SHA-256

Each grid keeps the mean, the valid and the total pixel counts, so 1° cells on either registration of the
parameter maps (centres on integer or on half-integer degrees) are sums of 2 × 2 of these cells.

Run:  python -I lab/moon-spatial-colour/reduce_wac.py [--only 566]   (--only: one band, for a quick check)
"""
import hashlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
DATA = HERE / "data" / "wac"
OUT = HERE / "inputs" / "wac"
STORE = ("https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/"
         "LROLRC_2001/DATA/")
BANDS = (321, 360, 415, 566, 604, 643, 689)
R_MOON_M = 1737400.0
M_PER_DEG = R_MOON_M * np.pi / 180.0
MISSING_BELOW = -1e30  # the missing constant 0xFF7FFFFB is −3.4028e38

# The near side: tiles covering longitudes 0–90 and 270–360 (= −90…0), north and south.
TILES = {
    "mdrhap": [f"MDR/WAC_HAPKE/WAC_HAPKE_{{b}}NM_E350{h}.IMG" for h in ("N0450", "S0450", "N3150", "S3150")],
    "emp": [f"MDR/WAC_EMP/WAC_EMP_{{b}}NM_E300{h}_064P.IMG" for h in ("N0450", "S0450", "N3150", "S3150")],
}


def get(url: str, dest: Path) -> tuple[int, str]:
    """Download url to dest, three tries; return (bytes, sha256)."""
    for attempt in range(3):
        try:
            h, n = hashlib.sha256(), 0
            with urllib.request.urlopen(url, timeout=300) as r, open(dest, "wb") as f:
                while chunk := r.read(1 << 22):
                    h.update(chunk)
                    f.write(chunk)
                    n += len(chunk)
            return n, h.hexdigest()
        except OSError as e:
            print(f"  retry {attempt + 1}: {e}", flush=True)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"failed: {url}")


def label(xml: str) -> dict:
    """The array and map geometry from a PDS4 label (the first Array_2D_Image)."""
    def one(tag):
        return re.search(rf"<(?:\w+:)?{tag}[^>]*>([^<]+)<", xml).group(1).strip()

    arr = re.search(r"<Array_2D_Image>(.*?)</Array_2D_Image>", xml, re.S).group(1)
    lines, samples = (int(v) for v in re.findall(r"<elements>(\d+)</elements>", arr))
    assert re.search(r"<data_type>IEEE754LSBSingle</data_type>", arr)
    assert one("longitude_direction") == "Positive East"
    return dict(offset=int(re.search(r"<offset[^>]*>(\d+)</offset>", arr).group(1)), lines=lines, samples=samples,
                x0=float(one("upperleft_corner_x")), y0=float(one("upperleft_corner_y")),
                scale=float(one("pixel_scale_x")), west=float(one("west_bounding_coordinate")))


def pds3(path: Path, lab: dict, rel: str):
    """The attached PDS3 header must agree with the PDS4 label (the parameter maps' PDS4 offset does not)."""
    text = path.open("rb").read(lab["offset"] or 65536).decode("ascii", "replace")
    value = lambda key: int(re.search(rf"^\s*{key}\s*=\s*(\d+)", text, re.M).group(1))
    image_at = (value(r"\^IMAGE") - 1) * value("RECORD_BYTES")
    assert image_at == lab["offset"], (rel, "PDS3 ^IMAGE at", image_at, "PDS4 offset", lab["offset"])
    assert value("LINES") == lab["lines"] and value("LINE_SAMPLES") == lab["samples"], (rel, "PDS3 shape")


def centres(lab: dict) -> tuple[np.ndarray, np.ndarray]:
    """Pixel-centre latitude and longitude (deg, longitude in −180…180) of the tile's lines and samples.

    The tile's longitude comes from its west bound; the corner gives only the sub-pixel offset. The PDS4 labels of
    the 270–360° tiles put their corner at x = −270° (their bounds and their PDS3 SAMPLE_PROJECTION_OFFSET say
    +270°), so the corner's whole degrees must match the bound up to that sign."""
    lat = (lab["y0"] - (np.arange(lab["lines"]) + 0.5) * lab["scale"]) / M_PER_DEG
    corner = lab["x0"] / M_PER_DEG
    whole = round(corner)
    assert abs(whole) % 360 == lab["west"] % 360, ("corner", corner, "west bound", lab["west"])
    lon = lab["west"] + (corner - whole) + (np.arange(lab["samples"]) + 0.5) * lab["scale"] / M_PER_DEG
    return np.round(lat, 9), np.round((lon + 180.0) % 360.0 - 180.0, 9)


class Grid:
    """Sums and counts on a lat/lon grid; cells are half-open [edge, edge + step), the top edge inclusive."""

    def __init__(self, lat_edges: np.ndarray, lon_edges: np.ndarray):
        self.lat_edges, self.lon_edges = lat_edges, lon_edges
        self.sum = np.zeros((len(BANDS), len(lat_edges) - 1, len(lon_edges) - 1))
        self.count = np.zeros_like(self.sum)
        self.pixels = np.zeros_like(self.sum)  # pixels whose centre falls in the cell, valid or not

    def index(self, edges: np.ndarray, v: np.ndarray) -> np.ndarray:
        i = np.searchsorted(edges, v, side="right") - 1
        i[v == edges[-1]] = len(edges) - 2
        i[(v < edges[0]) | (v > edges[-1])] = -1
        return i

    def add(self, band: int, image: np.ndarray, lat: np.ndarray, lon: np.ndarray):
        li, si = self.index(self.lat_edges, lat), self.index(self.lon_edges, lon)
        rows, cols = np.nonzero(li >= 0)[0], np.nonzero(si >= 0)[0]
        if rows.size == 0 or cols.size == 0:
            return
        assert rows[-1] - rows[0] + 1 == rows.size and cols[-1] - cols[0] + 1 == cols.size
        block = image[rows[0]: rows[-1] + 1, cols[0]: cols[-1] + 1].astype(np.float64)
        valid = np.isfinite(block) & (block > MISSING_BELOW)
        nc = self.sum.shape[2]
        cell = (li[rows][:, None] * nc + si[cols][None, :]).ravel()
        size = self.sum.shape[1] * nc
        self.sum[band] += np.bincount(cell, np.where(valid, block, 0.0).ravel(), size).reshape(self.sum.shape[1:])
        self.count[band] += np.bincount(cell, valid.ravel().astype(float), size).reshape(self.sum.shape[1:])
        self.pixels[band] += np.bincount(cell, minlength=size).reshape(self.sum.shape[1:])

    def save(self, path: Path, note: str):
        mean = np.where(self.count > 0, self.sum / np.maximum(self.count, 1), np.nan)
        np.savez_compressed(path, mean=mean.astype(np.float64), valid=self.count.astype(np.uint16),
                            pixels=self.pixels.astype(np.uint16), lat_edges=self.lat_edges,
                            lon_edges=self.lon_edges, bands_nm=np.array(BANDS), note=note)


def main():
    only = [int(sys.argv[sys.argv.index("--only") + 1])] if "--only" in sys.argv else list(BANDS)
    DATA.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    fine = Grid(np.arange(-70.0, 70.01, 0.5), np.arange(-90.0, 90.01, 0.5))
    emp = Grid(np.arange(-60.0, 60.01, 0.5), np.arange(-90.0, 90.01, 0.5))
    manifest, negatives, t0 = [], {}, time.time()
    for product, names in TILES.items():
        for b in only:
            for pattern in names:
                rel = pattern.format(b=b)
                xml_url, img_url = STORE + rel[:-4] + ".xml", STORE + rel
                xml_path, img_path = DATA / Path(rel).with_suffix(".xml").name, DATA / Path(rel).name
                n_x, sha_x = get(xml_url, xml_path)
                lab = label(xml_path.read_text(encoding="utf-8"))
                n_i, sha_i = get(img_url, img_path)
                assert n_i == lab["offset"] + 4 * lab["lines"] * lab["samples"], (rel, n_i)
                pds3(img_path, lab, rel)
                image = np.memmap(img_path, "<f4", "r", lab["offset"], (lab["lines"], lab["samples"]))
                lat, lon = centres(lab)
                if "S" in rel.split("_E3")[1][2:3]:  # a southern tile: an equator row is the northern tile's
                    lat = np.where(lat >= 0.0, np.nan, lat)
                k = BANDS.index(b)
                good = image[np.isfinite(lat)]
                negatives[rel] = int(np.count_nonzero((good > MISSING_BELOW) & (good <= 0)))
                (fine if product == "mdrhap" else emp).add(k, image, np.nan_to_num(lat, nan=-999.0), lon)
                del image, good
                img_path.unlink()
                manifest.append(dict(file=rel, url=img_url, bytes=n_i, sha256=sha_i, label_sha256=sha_x,
                                     lat_first=float(lat[np.isfinite(lat)][0]), lon_first=float(lon[0])))
                print(f"{time.time() - t0:7.0f} s  {rel}  {n_i / 1e6:.1f} MB", flush=True)
    for name, grid in (("mdrhap", fine), ("emp", emp)):  # every cell of every band read must hold pixels
        for b in only:
            empty = int((grid.pixels[BANDS.index(b)] == 0).sum())
            assert empty == 0, (name, b, empty, "empty cells")
    note = "block means of I/F over the valid pixels (NaN where none); valid and pixels are the counts"
    fine.save(OUT / "mdrhap_0p5.npz", "MDRHAP; " + note)
    emp.save(OUT / "emp_0p5.npz", "WAC_EMP 64 px/deg; " + note)
    (OUT / "manifest.json").write_text(json.dumps(dict(bands_nm=only, files=manifest, nonpositive_valid=negatives,
                                                       seconds=time.time() - t0), indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
