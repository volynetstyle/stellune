"""Read the curves of Ugolnikov, Maslov & Korotkiy, "Lunar eclipse of June 15, 2011: three-color umbra surface
photometry" (arXiv:1106.6178v1), Fig. 2, from the vector paths of the PDF. No hand digitising.

The figure is drawn as short filled pieces. A solid curve's pieces touch; a dashed curve's pieces have gaps between
them. The axes come from the PDF's own tick marks: x from 0 to 0.8° in 8 ticks, y from 1e-5 to 1e-2 in 4 ticks.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/observed/extract_2011.py <the arXiv PDF>
Writes lab/eclipse-limb/observed/2011-06-15_fig2.csv and .json (the calibration and the checks).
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
SHA256 = "366b6bd302937530f52d8fc3768be26ebb75657dba5072a3bd07d0733b67c043"  # arXiv:1106.6178v1, as fetched
PAGE = 3  # the fourth page


def mul(a, b):
    return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2],
            a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]


def filled_pieces(pdf):
    """Every filled subpath of the page, in page coordinates."""
    r = pypdf.PdfReader(pdf)
    cs = ContentStream(r.pages[PAGE].get_contents(), r)
    m, stack, cur, sub, out = [1, 0, 0, 1, 0, 0], [], [], [], []
    ap = lambda x, y: (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
    for ops, op in cs.operations:
        op = op.decode()
        if op == "q":
            stack.append(m)
        elif op == "Q":
            m = stack.pop()
        elif op == "cm":
            m = mul([float(v) for v in ops], m)
        elif op == "m":
            if len(sub) > 1:
                cur.append(sub)
            sub = [ap(*map(float, ops))]
        elif op == "l":
            sub.append(ap(*map(float, ops)))
        elif op == "re":
            x, y, w, h = map(float, ops)
            cur.append([ap(x, y), ap(x + w, y), ap(x + w, y + h), ap(x, y + h)])
        elif op in ("S", "s", "B", "b", "f", "F", "f*", "n"):
            if len(sub) > 1:
                cur.append(sub)
            if op in ("f", "F", "f*", "B", "b"):
                out += [np.array(s) for s in cur]
            cur, sub = [], []
    return out


def main(pdf):
    digest = hashlib.sha256(Path(pdf).read_bytes()).hexdigest()
    assert digest == SHA256, f"not the PDF this was written for: {digest}"
    pieces = filled_pieces(pdf)
    small = [a for a in pieces if len(a) <= 6 and np.ptp(a, 0).max() < 12]
    centre = lambda a: a.mean(0)
    # ---- the axes, from the tick marks -------------------------------------------------------------------------
    xt = sorted(centre(a)[0] for a in small if 549.0 < a[:, 1].min() < 550.5 and np.ptp(a[:, 1]) > 2.5)
    yt = sorted(centre(a)[1] for a in small if 131.5 < a[:, 0].min() < 132.5)
    assert len(xt) == 9 and len(yt) == 4, (xt, yt)
    deg = lambda X: np.interp(X, xt, np.linspace(0.0, 0.8, 9))
    lg = lambda Y: np.interp(Y, yt, [-5.0, -4.0, -3.0, -2.0])
    calib = {"x_ticks_pt": xt, "x_tick_spacing_spread_pt": float(np.ptp(np.diff(xt))),
             "y_ticks_pt": yt, "y_decade_spacing_spread_pt": float(np.ptp(np.diff(yt)))}
    # ---- the curves' pieces inside the frame ---------------------------------------------------------------------
    inside = [a for a in small if 136.5 < centre(a)[0] < 505 and 555 < centre(a)[1] < 780
              and not (abs(centre(a)[0] - 474.3) < 1.5 and np.ptp(a[:, 0]) < 2)]
    cent = np.array([centre(a) for a in inside])
    n = len(inside)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(n):
        for j in np.where(np.hypot(*(cent - cent[i]).T) < 14)[0]:
            if j > i:
                a, b = inside[i], inside[j]
                if np.hypot(a[:, None, 0] - b[None, :, 0], a[:, None, 1] - b[None, :, 1]).min() < 0.35:
                    parent[find(i)] = find(j)
    root = np.array([find(i) for i in range(n)])
    roots, counts = np.unique(root, return_counts=True)
    solid = roots[counts >= 5]
    assert len(solid) == 3, counts[counts >= 5]
    groups = {r: cent[root == r] for r in solid}
    by_xmin = sorted(groups, key=lambda r: groups[r][:, 0].min())
    both867, c677, c503 = (groups[r] for r in by_xmin)  # 867 W+E start at the centre, 677 at 0.14°, 503 at 0.39°
    # 867 W and E share the centre and part where they diverge: W above, E below a running divide
    pts = both867[np.argsort(both867[:, 0])]
    w, e = [], []
    up, lo = 681.5, 679.5
    for x, y in pts:
        if abs(y - up) <= abs(y - lo):
            w.append((x, y))
            up = y
        else:
            e.append((x, y))
            lo = y
    curves = {"867 W observed": np.array(w), "867 E observed": np.array(e), "677 W observed": c677,
              "503 W observed": c503}
    # The dashed theory curves: every other piece, to the nearest of three guides (left out past 460 pt, where they
    # converge on the umbra's border)
    dashed = cent[np.isin(root, solid, invert=True)]
    guides = {"867 theory": [(137, 764), (300, 755), (400, 753), (440, 757), (465, 770)],
              "677 theory": [(137, 700), (300, 710), (400, 722), (440, 733), (462, 750)],
              "503 theory": [(232, 556), (300, 607), (400, 666), (440, 700), (465, 740)]}
    dist = np.array([np.abs(dashed[:, 1] - np.interp(dashed[:, 0], *np.array(g).T, left=np.nan, right=np.nan))
                     for g in guides.values()])
    dist = np.where(np.isnan(dist), np.inf, dist)
    pick = np.argmin(dist, 0)
    ok = (dist.min(0) < 6) & (dashed[:, 0] < 460)
    for k, name in enumerate(guides):
        curves[name] = dashed[ok & (pick == k)]
    rows = []
    for name, c in curves.items():
        c = c[np.argsort(c[:, 0])]
        for X, Y in c:
            rows.append({"curve": name, "distance_deg": round(float(deg(X)), 5),
                         "log10_relative_brightness": round(float(lg(Y)), 4)})
    checks = {
        "calibration": calib,
        "pieces_inside_frame": n,
        "assigned": {k: int(len(v)) for k, v in curves.items()},
        "dashed_unassigned": int((~ok).sum()),
        "line_width_pt_typical": float(np.median([np.ptp(a, 0).min() for a in inside])),
        "pt_per_decade": float(np.mean(np.diff(yt))),
        "umbra_border_deg": float(deg(474.3)),
    }
    with open(HERE / "2011-06-15_fig2.csv", "w", newline="\n", encoding="utf-8") as f:
        wr = csv.DictWriter(f, ["curve", "distance_deg", "log10_relative_brightness"], lineterminator="\n")
        wr.writeheader()
        wr.writerows(rows)
    (HERE / "2011-06-15_fig2.json").write_text(json.dumps(checks, indent=2) + "\n", newline="\n")
    print(json.dumps(checks["assigned"]), "unassigned dashes", checks["dashed_unassigned"])


if __name__ == "__main__":
    main(sys.argv[1])
