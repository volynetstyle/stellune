"""What the size of the table of sunlight does to the sky: the live shader with the table of the branch against one of 512 x 512.

usage: between.py <air.json> <program.json> <fine.json>
"""
import json
import sys
from pathlib import Path

import numpy as np

from check import SUNS, seen

air, own, fine = (json.loads(Path(p).read_text()) for p in sys.argv[1:4])
own, fine = (np.moveaxis(np.array(p["radiance"]), 2, 0) for p in (own, fine))
(y, u, v), (fy, fu, fv) = seen(own, air), seen(fine, air)
print("own over fine; the Sun at", *SUNS)
print("luminance, worst direction, %: ", " ".join(f"{q:.3f}" for q in 100 * np.abs(y / fy - 1).max(1)))
print("u'v', worst, thousandths:      ", " ".join(f"{q:.3f}" for q in 1000 * np.hypot(u - fu, v - fv).max(1)))
print("one band, one direction, %:    ", " ".join(f"{q:.3f}" for q in 100 * np.abs(own / fine - 1).max((0, 2))))
