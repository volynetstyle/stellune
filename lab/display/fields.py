"""When does the two-state law of feasible.py differ from today's exposure of the sky at all? Arithmetic on round, stated
fields, not on frames. F = ∫L² dΩ / ∫L dΩ over the hemisphere the eye is under, after a blur of the eye's optics. Every light
gives the same two integrals; none is named. Where F <= q M the law is today's exposure for every pixel, whatever its light.

Run:  <venv>/python -I lab/display/fields.py
"""
import json
from pathlib import Path

import numpy as np

from importlib.util import module_from_spec, spec_from_file_location

spec = spec_from_file_location("feasible", Path(__file__).with_name("feasible.py"))
law = module_from_spec(spec)
spec.loader.exec_module(law)

BLUR = np.pi * np.radians(1.0 / 60) ** 2  # a disc of 1' radius: an assumption, it matters for points only
DISC = np.pi * np.radians(0.26) ** 2


def field(sky, lights):
    """sky cd/m² (uniform), lights: (illuminance lux, solid angle sr)."""
    first, second = 2 * np.pi * sky, 2 * np.pi * sky**2
    for lux, solid in lights:
        first += lux
        second += lux**2 / (solid + BLUR) + 2 * lux * sky
    return second / first


venus, sirius = 2.54e-6 * 10 ** (0.4 * 4.4), 2.54e-6 * 10 ** (0.4 * 1.46)
cases = {  # sky (= M), lights
    "moonless night": (3e-4, []),
    "moonless night, Sirius": (3e-4, [(sirius, 0)]),
    "moonless night, Venus": (3e-4, [(venus, 0)]),
    "twilight 0.1, Venus": (0.1, [(venus, 0)]),
    "twilight 3, Venus": (3.0, [(venus, 0)]),
    "night 0.03, full Moon": (0.03, [(3000 * DISC, DISC)]),
    "twilight 3, crescent 300 over a tenth": (3.0, [(300 * DISC / 10, DISC / 10)]),
    "low Moon of 1.4 in 0.05": (0.05, [(1.4 * DISC, DISC)]),
    "day 3000, no Sun": (3000.0, []),
    "day 3000, Moon": (3000.0, [(3000 * DISC, DISC)]),
    "day 3000, Sun": (3000.0, [(1e5, DISC)]),
}
out = {}
for name, (M, lights) in cases.items():
    F = field(M, lights)
    differs = bool(F > law.Q * M)
    row = {"F": float(f"{F:.3g}"), "q M": float(f"{law.Q * M:.3g}"), "differs from today": differs}
    if differs:
        for times in (10, 100, 1000):
            L = np.array(times * M)
            row[f"code of {times} M, now -> law"] = [round(float(law.code(law.one(L, F, M)))), round(float(law.code(law.two(L, F, M))))]
    out[name] = row
Path(__file__).with_name("fields.json").write_text(json.dumps(out, indent=1), newline="\n")
print("----")
for name, row in out.items():
    print(name, row)
