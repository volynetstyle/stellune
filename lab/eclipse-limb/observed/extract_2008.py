"""Read the measured umbra spectrum of 2008 Aug 16, 21:36 UT, from García Muñoz, Pallé, Zapatero Osorio & Martín,
"The impact of the Kasatochi eruption on the Moon's illumination during the August 2008 lunar eclipse"
(arXiv:1106.3050v1), supplementary Fig. I (page 20), from the PDF's vector paths. No hand digitising.

The page repeats the same measured spectrum (black, 0.43 pt) in five panels, each with a different model fit. The
spectrum is flux-uncalibrated: the authors scaled it to their models at 875 nm, so only its shape is a measurement.
Each panel is read on its own, and the five readings are compared: their spread is the reading's own error.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/observed/extract_2008.py <the arXiv PDF>
Writes lab/eclipse-limb/observed/2008-08-16_spectrum.csv and .json (the calibration and the checks).
"""
import csv
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import pypdf
from pypdf.generic import ContentStream

HERE = Path(__file__).resolve().parent
SHA256 = "c931f1daaef62ae937fc4206fbf060172a01edef933b96c7d5da3a9ea63b0f66"  # arXiv:1106.3050v1, as fetched
PAGE = 19  # the twentieth page
X_LEFT, X_RIGHT = 107.82, 491.12  # the frames' sides: 0.4 and 0.9 µm, with 50 ticks of 0.01 µm between
PANELS = [(182.23, 273.80), (273.80, 365.36), (365.36, 456.93), (456.93, 548.50), (548.50, 640.07)]  # 0 and 1


def mul(a, b):
    return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2],
            a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]


def strokes(pdf):
    """Every stroked subpath of the page with its colour and width, in page coordinates."""
    r = pypdf.PdfReader(pdf)
    cs = ContentStream(r.pages[PAGE].get_contents(), r)
    st = {"m": [1, 0, 0, 1, 0, 0], "rgb": (0.0, 0.0, 0.0), "w": 1.0}
    stack, cur, sub, out = [], [], [], []
    for ops, op in cs.operations:
        op = op.decode()
        m = st["m"]
        ap = lambda x, y: (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
        if op == "q":
            stack.append(dict(st))
        elif op == "Q":
            st = stack.pop()
        elif op == "cm":
            st["m"] = mul([float(v) for v in ops], st["m"])
        elif op == "w":
            st["w"] = float(ops[0])
        elif op == "RG":
            st["rgb"] = tuple(float(v) for v in ops)
        elif op == "G":
            st["rgb"] = (float(ops[0]),) * 3
        elif op == "m":
            if len(sub) > 1:
                cur.append(sub)
            sub = [ap(*map(float, ops))]
        elif op == "l":
            sub.append(ap(*map(float, ops)))
        elif op in ("S", "s", "f", "F", "f*", "B", "b", "n"):
            if len(sub) > 1:
                cur.append(sub)
            if op in ("S", "s", "B", "b"):
                out += [(st["rgb"], st["w"] * abs(st["m"][0]), np.array(s)) for s in cur]
            cur, sub = [], []
    return out


def ticks(lines, axis, lo, hi, at):
    """Positions of the short tick marks along one frame side."""
    pos = []
    for rgb, w, a in lines:
        if w < 0.3 and np.ptp(a, 0).max() < 8:
            along, across = (a[:, 0], a[:, 1]) if axis == "x" else (a[:, 1], a[:, 0])
            if np.ptp(along) < 0.05 and lo - 0.5 <= along.mean() <= hi + 0.5 and abs(across.mean() - at) < 6:
                pos.append(round(float(along.mean()), 2))
    return sorted(set(pos))


def main(pdf):
    digest = hashlib.sha256(Path(pdf).read_bytes()).hexdigest()
    assert digest == SHA256, f"not the PDF this was written for: {digest}"
    lines = strokes(pdf)
    black = [a for rgb, w, a in lines if rgb == (0.0, 0.0, 0.0) and 0.4 < w < 0.5]
    grid = np.round(np.arange(0.4005, 0.9, 0.001), 4)  # µm, 1 nm
    readings, checks = [], {"panels": []}
    for y0, y1 in PANELS:
        xt = ticks(lines, "x", X_LEFT, X_RIGHT, y0)
        yt = ticks(lines, "y", y0, y1, X_RIGHT)
        pts = np.concatenate([a for a in black if (a[:, 1] > y0 - 1).all() and (a[:, 1] < y1 + 1).all()
                              and np.ptp(a[:, 0]) > 1])
        pts = pts[np.argsort(pts[:, 0])]
        um = 0.4 + 0.5 * (pts[:, 0] - X_LEFT) / (X_RIGHT - X_LEFT)
        val = (pts[:, 1] - y0) / (y1 - y0)
        # the plotted polyline is the spectrum at its own sampling; 1 nm bins of its mean
        idx = np.clip(((um - 0.4) / 0.001).astype(int), 0, len(grid) - 1)
        s = np.bincount(idx, val, len(grid))
        n = np.bincount(idx, None, len(grid))
        with np.errstate(invalid="ignore", divide="ignore"):
            readings.append(np.where(n > 0, s / n, np.nan))
        checks["panels"].append({"frame_y_pt": [y0, y1], "x_ticks": len(xt), "x_tick_spacing_spread_pt":
                                 float(np.ptp(np.diff(xt))) if len(xt) > 2 else None, "y_ticks": len(yt),
                                 "y_tick_spacing_spread_pt": float(np.ptp(np.diff(yt))) if len(yt) > 2 else None,
                                 "points": int(len(pts)), "um_range": [float(um.min()), float(um.max())]})
    R = np.array(readings)
    mean = np.nanmean(R, 0)
    spread = np.nanmax(R, 0) - np.nanmin(R, 0)
    ok = np.isfinite(mean)
    checks["line_width_in_value"] = 0.43 / (PANELS[0][1] - PANELS[0][0])
    checks["panel_spread_median"] = float(np.nanmedian(spread))
    checks["panel_spread_max"] = float(np.nanmax(spread))
    checks["nm_with_data"] = int(ok.sum())
    with open(HERE / "2008-08-16_spectrum.csv", "w", newline="\n", encoding="utf-8") as f:
        wr = csv.writer(f, lineterminator="\n")
        wr.writerow(["wavelength_nm", "relative_flux", "spread_of_5_readings"])
        for g, m_, s_ in zip(grid[ok], mean[ok], spread[ok]):
            wr.writerow([round(g * 1000, 1), round(float(m_), 5), round(float(s_), 5)])
    (HERE / "2008-08-16_spectrum.json").write_text(json.dumps(checks, indent=2) + "\n", newline="\n")
    print(json.dumps({k: v for k, v in checks.items() if k != "panels"}),
          [(p["x_ticks"], p["y_ticks"], p["points"]) for p in checks["panels"]])


if __name__ == "__main__":
    main(sys.argv[1])
