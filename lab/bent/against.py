"""The live shader before and after, against the stored walks along bent rays (light 1), by the measure of step 5. PLAN.md, lab/twilight.

usage: against.py <air.json> <bands> <name=program.json> ...
"""
import json
import sys
from pathlib import Path

import numpy as np

from check import SUNS, seen

air = json.loads(Path(sys.argv[1]).read_text())
parts = {q["band"]: q for q in (json.loads(f.read_text()) for f in Path(sys.argv[2]).rglob("*.json"))}
truth = np.array([parts[b]["radiance"] for b in range(16)])
night = (683 * np.array(air["y"]) * air["sun"]) ** 2
for k, name in ((0, "straight"), (1, "bent")):
    y, u, v = seen(truth[..., k], air)
    print(f"\nagainst walks along {name} rays; the Sun at", *SUNS, "| luminance, %: the worst of 31 directions | the mean | the zenith | u'v' in thousandths: the worst | the zenith")
    for arg in sys.argv[3:]:
        label, path = arg.split("=")
        shown = np.moveaxis(np.array(json.loads(Path(path).read_text())["radiance"]), 2, 0)
        py, pu, pv = seen(shown, air)
        off, uv = 100 * (py / y - 1), 1000 * np.hypot(pu - u, pv - v)
        f = lambda q: " ".join(f"{x:+6.1f}" for x in q)
        print(f"{label:10} |", f([o[np.abs(o).argmax()] for o in off]), "|", f(off.mean(1)), "|", f(off[:, -1]), "|", f(uv.max(1)), "|", f(uv[:, -1]))
        for s in (2, 3, 4):
            print(f"    the Sun {SUNS[s]}: by band, mean over directions, %:", f(100 * (shown[:, s] / truth[:, s, :, k] - 1).mean(1)))
