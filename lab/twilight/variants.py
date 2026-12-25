"""What makes the program's twilight too blue: each variant of variant.sh against the stored walks along straight rays, step 4's measure.

usage: variants.py <air.json> <folder of the bands> <folder of variants, each with program.json>
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import SUNS, seen
from report import noise


def main(air, folder, variants):
    parts = {q["band"]: q for q in (json.loads(f.read_text()) for f in Path(folder).rglob("*.json"))}
    truth, cov = (np.array([parts[b][k] for b in range(16)]) for k in ("radiance", "covariance"))
    straight = truth[..., 0]
    y, u, v = seen(straight, air)
    error = noise(straight, cov[..., 0, 0], air)
    print("the Sun at", *SUNS, "| luminance, %, the worst of 31 directions | u'v' in thousandths, the worst; gate 5 down to -6 | the mean over directions at 392, 542 and 692 nm, %, the Sun -6 and -9")
    print(f"{'noise of the walks':22} | {'':34} |", *(f"{1000 * e.max():6.1f}" for e in error))
    for f in sorted(Path(variants).rglob("program.json")):
        shown = np.moveaxis(np.array(json.loads(f.read_text())["radiance"]), 2, 0)
        py, pu, pv = seen(shown, air)
        off = 100 * (py / y - 1)
        worst = [o[np.abs(o).argmax()] for o in off]
        uv = 1000 * np.hypot(pu - u, pv - v).max(1)
        band = 100 * (shown / straight - 1).mean(2)
        print(f"{f.parent.name:22} |", *(f"{w:+6.1f}" for w in worst), "|", *(f"{c:6.1f}" for c in uv), "|", *(f"{band[b, 3]:+6.1f}" for b in (0, 6, 12)), "|", *(f"{band[b, 4]:+6.1f}" for b in (0, 6, 12)), "|", "within the gate at -6" if uv[3] <= 5 else "")


if __name__ == "__main__":
    main(json.loads(Path(sys.argv[1]).read_text()), sys.argv[2], sys.argv[3])
