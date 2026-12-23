"""One band of WAC_EMP over the whole Moon on the asset's grid, 2048 × 1024 (CONTRACT.md). Runs in CI, a job per band.

    python -I lab/moon-surface/build_map.py 566     inputs/map/566.npz
    python -I lab/moon-surface/build_map.py test    the polar projection against itself

Everything is one product with one normalisation (i = 30°, e = 0°, g = 30°): eight equirectangular tiles to 60° of
latitude and two polar stereographic ones beyond. No other source fills anything; cells without data stay NaN.
"""
import json
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "moon-spatial-colour"))
import reduce_wac as rw  # noqa: E402

W, H = 2048, 1024
SUB = 4  # samples per side of a polar cell


def polar_xy(lat, lon, north):
    """Polar stereographic on the sphere, in degrees of arc at the pole: x to the right, y upwards."""
    rho = np.degrees(2 * np.tan(np.radians(90 - np.abs(lat)) / 2))
    a = np.radians(lon)
    return rho * np.sin(a), (-rho if north else rho) * np.cos(a)


def shrink(a, k):
    """Means over k × k of the valid pixels; NaN if under half are."""
    n = a.shape[0] // k
    out = np.full((n, n), np.nan)
    for i in range(n):
        rows = a[i * k:(i + 1) * k, :n * k].astype(np.float64)
        ok = np.isfinite(rows) & (rows > rw.MISSING_BELOW)
        total = np.where(ok, rows, 0).reshape(k, n, k).sum(axis=(0, 2))
        count = ok.reshape(k, n, k).sum(axis=(0, 2))
        out[i] = np.where(count >= k * k / 2, total / np.maximum(count, 1), np.nan)
    return out


def polar_rows(small, per_degree, north, lon_shift=0.0, mirror=1):
    """The asset's rows beyond 60°, from north to south, each cell the mean of SUB² nearest samples."""
    lat_edges = 90 - np.arange(H + 1) * 180 / H
    rows = [r for r in range(H) if (lat_edges[r + 1] >= 60 if north else lat_edges[r] <= -60)]
    n, out = small.shape[0], np.full((len(rows), W), np.nan)
    f = (np.arange(SUB) + 0.5) / SUB
    lon = (-180 + (np.arange(W)[:, None] + f) * 360 / W).ravel()
    for k, r in enumerate(rows):
        lat = lat_edges[r] - f * 180 / H
        x, y = polar_xy(lat[:, None], mirror * lon[None, :] + lon_shift, north)
        c = np.floor(n / 2 + x * per_degree).astype(int)
        q = np.floor(n / 2 - y * per_degree).astype(int)
        inside = (c >= 0) & (c < n) & (q >= 0) & (q < n)
        v = np.where(inside, small[np.clip(q, 0, n - 1), np.clip(c, 0, n - 1)], np.nan).reshape(SUB, W, SUB)
        ok = np.isfinite(v)
        got = ok.sum(axis=(0, 2))
        out[k] = np.where(got >= SUB * SUB / 2, np.where(ok, v, 0).sum(axis=(0, 2)) / np.maximum(got, 1), np.nan)
    return np.array(rows), out


def seam(polar_row, belt_row):
    ok = np.isfinite(polar_row) & np.isfinite(belt_row)
    return float(np.corrcoef(polar_row[ok], belt_row[ok])[0, 1]), float(np.median(polar_row[ok] / belt_row[ok]))


def build(band):
    t0 = time.time()
    data, dest = HERE / "data" / "map", HERE / "inputs" / "map"
    data.mkdir(parents=True, exist_ok=True)
    dest.mkdir(parents=True, exist_ok=True)
    grid = rw.Grid(np.linspace(-90, 90, H + 1), np.linspace(-180, 180, W + 1))
    files, seams = [], {}

    def tile(rel):
        lab_path, img = data / "label.xml", data / "tile.img"
        rw.get(rw.STORE + rel + ".xml", lab_path)
        xml = lab_path.read_text(encoding="utf-8")
        size, sha = rw.get(rw.STORE + rel + ".IMG", img)
        files.append(dict(file=rel + ".IMG", url=rw.STORE + rel + ".IMG", bytes=size, sha256=sha))
        print(f"{time.time() - t0:6.0f} s  {rel}", flush=True)
        return xml, img

    for half in "NS":
        for east in ("0450", "1350", "2250", "3150"):
            rel = f"MDR/WAC_EMP/WAC_EMP_{band}NM_E300{half}{east}_064P"
            xml, img = tile(rel)
            lab = rw.label(xml)
            rw.pds3(img, lab, rel)
            image = np.memmap(img, "<f4", "r", lab["offset"], (lab["lines"], lab["samples"]))
            lat, lon = rw.centres(lab)
            on = lat < 0 if half == "S" else lat >= 0
            rows = np.nonzero(on & (np.abs(lat) <= 60))[0]
            # Columns of a tile that ends at ±180° may wrap: in two runs.
            si = grid.index(grid.lon_edges, lon)
            li = grid.index(grid.lat_edges, lat[rows])
            block = image[rows[0]:rows[-1] + 1].astype(np.float64)
            ok = np.isfinite(block) & (block > rw.MISSING_BELOW)
            cell = (li[:, None] * W + si[None, :]).ravel()
            grid.sum[0] += np.bincount(cell, np.where(ok, block, 0).ravel(), H * W).reshape(H, W)
            grid.count[0] += np.bincount(cell, ok.ravel().astype(float), H * W).reshape(H, W)
            grid.pixels[0] += np.bincount(cell, minlength=H * W).reshape(H, W)
            del image, block, ok
            img.unlink()
    with np.errstate(invalid="ignore", divide="ignore"):
        belt = np.where(grid.count[0] >= 0.5 * np.maximum(grid.pixels[0], 1), grid.sum[0] / grid.count[0], np.nan)[::-1]
    out = belt.copy()
    source = np.where(np.isfinite(belt), 1, 0).astype(np.uint8)
    for north in (True, False):
        rel = f"MDR/WAC_EMP/WAC_EMP_{band}NM_P900{'N' if north else 'S'}0000_152P"
        xml, img = tile(rel)
        arr = xml[xml.index("<Array_2D_Image>"):]
        n = int(arr.split("<elements>")[1].split("<")[0])
        offset = int(arr.split("<offset")[1].split(">")[1].split("<")[0])
        assert img.stat().st_size == offset + 4 * n * n, (img.stat().st_size, offset, n)
        k = 8
        small = shrink(np.memmap(img, "<f4", "r", offset, (n, n)), k)
        img.unlink()
        edge = belt[[r for r in range(H) if 58.5 < (1 if north else -1) * (90 - (r + 0.5) * 180 / H) < 59.8]].mean(axis=0)
        tries = {}
        for mirror in (1, -1):
            for shift in (0, 90, 180, 270):
                rows, v = polar_rows(small, 152 / k, north, shift, mirror)
                near = v[np.abs(90 - (rows + 0.5) * 180 / H) < 61.3].mean(axis=0)
                tries[f"{mirror} {shift}"] = seam(near, edge)
        best = max(tries, key=lambda q: tries[q][0])
        seams["north" if north else "south"] = dict(tries=tries, best=best)
        print("seam", "north" if north else "south", tries, flush=True)
        assert best == "1 0" and tries[best][0] > 0.8, ("the polar tile does not join the belt", tries)
        rows, v = polar_rows(small, 152 / k, north)
        out[rows] = v
        source[rows] = np.where(np.isfinite(v), 2, 0)
    np.savez_compressed(dest / f"{band}.npz", iof=out.astype(np.float32), source=source)
    empty = ~np.isfinite(out)
    lat = 90 - (np.arange(H) + 0.5) * 180 / H
    (dest / f"{band}.json").write_text(json.dumps(dict(
        band_nm=band, files=files, seams=seams, empty_cells=int(empty.sum()),
        empty_by_latitude={f"{a}..{a + 10}": int(empty[(lat >= a) & (lat < a + 10)].sum()) for a in range(-90, 90, 10)},
        seconds=time.time() - t0), indent=1) + "\n", encoding="utf-8", newline="\n")
    print("empty", int(empty.sum()), "median", float(np.nanmedian(out)), f"{time.time() - t0:.0f} s")


def test():
    """A pattern written in the projection comes back in latitude and longitude, both poles."""
    ok = True
    for north in (True, False):
        n, per = 1164, 19.0
        yy, xx = np.indices((n, n))
        x, y = (xx + 0.5 - n / 2) / per, (n / 2 - yy - 0.5) / per
        lat = 90 - np.degrees(2 * np.arctan(np.radians(np.hypot(x, y)) / 2))
        lon = np.degrees(np.arctan2(x, -y if north else y))
        f = lambda la, lo: 1 + 0.3 * np.cos(np.radians(3 * lo + 20)) * np.cos(np.radians(la)) + 0.1 * np.sin(np.radians(6 * la))  # noqa: E731
        rows, v = polar_rows(f(lat, lon), per, north)
        la = np.abs(90 - (rows + 0.5) * 180 / H)
        want = f(la[:, None], (-180 + (np.arange(W) + 0.5) * 360 / W)[None, :])
        worst = float(np.nanmax(np.abs(v - want)))
        inside = la > 61
        print("north" if north else "south", "worst", worst, "missing", int(np.isnan(v[inside]).sum()))
        ok &= worst < 0.01 and not np.isnan(v[inside]).any()
    print("test", "passed" if ok else "FAILED")


if __name__ == "__main__":
    test() if sys.argv[1] == "test" else build(int(sys.argv[1]))
