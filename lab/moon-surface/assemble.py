"""The asset of the Moon's surface from the six bands (BUILD.md): out/moon.webp, out/moon.json, out/filled.png.

    python -I lab/moon-surface/assemble.py
"""
import hashlib
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import epic as E  # noqa: E402

BANDS = [360, 415, 566, 604, 643, 689]
W, H = 2048, 1024
LAT = 90 - (np.arange(H) + 0.5) * 180 / H


def bridge(bands, k):
    """Per pole and band, what brings the polar tiles to the level of the belt, through MDRHAP on the near side."""
    m = E.sp.load_grid("mdrhap")
    hap = np.where(m["valid"] >= 0.5 * m["pixels"], m["mean"], np.nan)[1:]
    # The map's cells averaged on the 0.5° cells.
    lon = -180 + (np.arange(W) + 0.5) * 360 / W
    r = np.floor((LAT + 70) * 2).astype(int)
    c = np.floor((lon + 90) * 2).astype(int)
    rows, cols = (r >= 0) & (r < 280), (c >= 0) & (c < 360)
    cell = (r[rows][:, None] * 360 + c[cols][None, :]).ravel()
    lat = -70 + (np.arange(280) + 0.5) / 2
    out, seams = {}, {}
    ratio = []
    for b, band in enumerate(bands):
        v = band[rows][:, cols].ravel()
        ok = np.isfinite(v)
        mean = np.bincount(cell, np.where(ok, v, 0), 280 * 360) / np.maximum(np.bincount(cell, ok.astype(float), 280 * 360), 1e-9)
        ratio.append(np.where(mean > 0, mean, np.nan).reshape(280, 360) / hap[b])
    ratio = np.array(ratio)
    for name, sign in (("north", 1), ("south", -1)):
        belt, polar = (sign * lat > 50) & (sign * lat < 60), (sign * lat > 60.5) & (sign * lat < 70)
        out[name] = np.nanmedian(ratio[:, belt], axis=(1, 2)) / np.nanmedian(ratio[:, polar], axis=(1, 2))
        near = lambda a, b: np.nanmedian(ratio[:, (sign * lat > a) & (sign * lat < b)], axis=(1, 2))  # noqa: E731
        seams[name] = float(k @ (near(60.5, 62) * out[name] / near(58, 60))) - 1  # Amendment 1: against MDRHAP
    return out, seams


def fill(Y):
    """Cells without data: the Gaussian mean of the measured surface around, on a plane over each pole."""
    out, n, per = Y.copy(), 1400, 20.0  # pixels per degree of arc at the pole
    lon = np.radians(-180 + (np.arange(W) + 0.5) * 360 / W)
    for north in (True, False):
        rows = np.nonzero(LAT > 56 if north else LAT < -56)[0]
        yy, xx = np.indices((n, n)) + 0.5 - n / 2
        lat = 90 - np.hypot(xx, yy) / per
        r = np.clip(np.floor((90 - (lat if north else -lat)) * H / 180).astype(int), 0, H - 1)
        c = np.floor((np.degrees(np.arctan2(xx, yy)) + 180) * W / 360).astype(int) % W
        plane = np.where(lat > 57, Y[r, c], np.nan)
        ok = np.isfinite(plane).astype(float)
        value, need = np.nan_to_num(plane), ~np.isfinite(plane)
        got = np.where(need, np.nan, plane)
        for sigma in (2, 4, 8, 16, 32, 64):
            weight = ndimage.gaussian_filter(ok, sigma)
            take = need & (weight > 0.2)
            got[take] = (ndimage.gaussian_filter(value, sigma) / np.maximum(weight, 1e-9))[take]
            need &= ~take
        la, lo = np.meshgrid(LAT[rows], lon, indexing="ij")
        rho = (90 - np.abs(la)) * per
        at = [rho * np.cos(lo) + n / 2 - 0.5, rho * np.sin(lo) + n / 2 - 0.5]
        smooth = ndimage.map_coordinates(np.nan_to_num(got), at, order=1)
        hole = ~np.isfinite(out[rows])
        out[rows] = np.where(hole, smooth, out[rows])
    assert np.isfinite(out).all() and out.min() > 0
    return out


def main():
    maps = [np.load(HERE / "inputs/map" / f"{b}.npz") for b in BANDS]
    bands = [m["iof"].astype(np.float64) for m in maps]
    k = E.weights(E.sp.WAC_NM[1:])
    factors, seams = bridge(bands, k)
    for b, m in enumerate(maps):
        for name, half in (("north", LAT > 0), ("south", LAT < 0)):
            on = (m["source"] == 2) & half[:, None]
            bands[b][on] *= factors[name][b]
    raw = np.tensordot(k, np.array(bands), 1)
    steps = {name: float(np.median(raw_mean(raw, s * 60.0, s * 61.3)) / np.median(raw_mean(raw, s * 58.7, s * 60.0)) - 1)
             for name, s in (("north", 1), ("south", -1))}
    Y = fill(raw)
    level = float(np.median(Y[np.abs(LAT) < 60]))
    Y /= level
    low, high = np.percentile(Y, [0.003, 99.997])
    code = np.clip(np.rint(255 * np.log(Y / low) / np.log(high / low)), 0, 255).astype(np.uint8)
    back = low * (high / low) ** (code / 255.0)
    clipped = (Y < low) | (Y > high)
    error = np.abs(back / Y - 1)[~clipped]
    sizes = {}
    for kind, options in (("PNG", dict(optimize=True)), ("WEBP", dict(lossless=True, quality=100, method=6, exact=True))):
        f = io.BytesIO()
        Image.fromarray(code).convert("RGB" if kind == "WEBP" else "L").save(f, kind, **options)
        sizes[kind] = len(f.getvalue())
        best = f.getvalue()
    (HERE / "out/moon.webp").write_bytes(best)
    again = np.asarray(Image.open(HERE / "out/moon.webp").convert("RGB"))
    assert (again == code[..., None]).all()
    Image.fromarray(np.where(np.isfinite(raw), 0, 255).astype(np.uint8)).save(HERE / "out/filled.png", optimize=True)
    record = dict(low=float(low), high=float(high), ratio=float(high / low), level_iof=level, bridge={n: v.tolist() for n, v in factors.items()},
                  weights=k.tolist(), brightness_step_at_60=steps, seam_at_60=seams, coding_max=float(error.max()), coding_rms=float(np.sqrt(np.mean(error**2))),
                  clipped=float(clipped.mean()), filled=float(np.isnan(raw).mean()), bytes=sizes, sha256=hashlib.sha256(best).hexdigest())
    (HERE / "out/moon.json").write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8", newline="\n")
    np.save(HERE / "data/Y.npy", back)
    print(json.dumps(record, indent=1))
    ok = error.max() < 0.005 and clipped.mean() <= 1e-4 and max(abs(v) for v in seams.values()) < 0.02
    print("gates of the map", "passed" if ok else "FAILED")


def raw_mean(Y, a, b):
    on = (LAT > min(a, b)) & (LAT < max(a, b))
    return np.nanmean(Y[on], axis=0)


if __name__ == "__main__":
    main()
