"""The candidate of LAW.md (sigma 1 deg, p 4, q 4, c 2) with three states of the eye M: without the disc, as meter.wgsl does today;
with it, weighted by the light; with it, as the mean of the logarithm. Synthetic discs of local.py, code of the disc's lit part.

Run:  <venv>/python -I lab/display/candidate.py
"""
import contextlib
import io
from pathlib import Path

import numpy as np

here = Path(__file__).with_name("local.py")
g = {"__file__": str(here)}
with contextlib.redirect_stdout(io.StringIO()):  # its definitions and fields, not its search
    exec(here.read_text(encoding="utf-8").split("rows = []")[0], g)
code, shown = g["code"], g["shown"]
for name, (L, on, step, lit, sky, thin) in g["fields"].items():
    F = g["place"](L, step, 1, 4, True)
    states = {"without": sky, "by light": float((L**2).sum() / L.sum()), "by log": float(np.exp(np.log(L).mean()))}
    old = L * g["law"].today(1.0, lit, sky)
    print(f"{name:28s} today {code(old)[on].mean():.1f}", *(f"| {k}: M {M:.3g}, {code(shown(L, F, M, 4.0, 2))[on].mean():.1f}" for k, M in states.items()))
for fill in (0.3, 0.5, 0.7, 0.85, 0.95):  # a full Moon that fills a share of the view, sky 0.03
    M = 3000**fill * 0.03 ** (1 - fill)
    print(f"disc fills {fill:.2f}: M by log {M:.3g}, code {float(code(shown(np.array(3000.0), 3000.0, M, 4.0, 2))):.1f}")
for radius in (0.26, 5):  # gate 3 with M by log: the disc's light times 1 ... 1e-5
    base, on, step = g["disc"](radius, 3000.0, 0.0)
    shares = 10 ** -np.linspace(0, 5, 41)
    rows = []
    for share in shares:
        L = base * share + 0.03
        M = float(np.exp(np.log(L).mean()))
        y = shown(L, g["place"](L, step, 1, 4, True), M, 4.0, 2)
        rows.append((y[on].mean(), y[0, 0], L[on].mean() / L[0, 0]))
    y, sky, ratio = np.array(rows).T
    print(f"dim sweep, {radius} deg: largest step up {(y[1:] / y[:-1] - 1).max():+.4f}; lighter than the sky while twice its light:", bool((y > sky)[ratio >= 2].all()))
