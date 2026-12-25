"""tools/k2b.py with light that is made up in place of the solver: everything else is tried before anything is solved. Nothing it says means
anything, and every word is PASSED, so that the next stage starts.

usage: as k2b.py. BREAK=particle in the environment: one of the hardest stays wrong whatever is done, and the run has to stop
"""

import hashlib
import os
import sys
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path("lab/aerosol").resolve()), str(Path("lab/aerosol/tools").resolve())]
import far
import k2b

KNOWN = {}
stands, end, gathered = k2b.stands, k2b.end, k2b.k2.gathered


def known(made):
    KNOWN.update(stands(made))
    return dict(KNOWN)


def stored(parts):
    got, why = gathered(parts)
    if sys.argv[1] == "reused":
        KNOWN.update({p: v for (p, r), v in got.items() if r == "rule"})
    return got, why


def passed(out, title):
    end(out, title)
    print(f"\n{title}: PASSED")


def run(program, p, way, work, threads=1, what="rule", angles=k2b.ANGLES):
    """Of what stands from the first run, or was made up in an earlier stage, the same light comes back."""
    n, k, ratio, x = p
    took = k2b.cost(p, way, what)
    if p in KNOWN:
        sums, light = KNOWN[p][:2]
        return k2b.parted([*sums[:5], took, 0 if what == "digits" else sums[6]], light, k2b.ANGLES)
    area, ext, light = far.outside(x, n, k, ((ratio, 1.0),))
    light = area * light * (1 + 0.2 * np.exp(-2 * k * x))
    sca = np.trapezoid(light[0] * np.sin(np.radians(k2b.ANGLES)), np.radians(k2b.ANGLES)) / 2
    at = int(hashlib.sha256(repr((p, way)).encode()).hexdigest(), 16) % 10  # some need more than one try
    odd = 1e-8 if what != "rule" or at > 2 else 1e-2 if at == 0 and way == k2b.tries(p)[0] else 1e-4
    if os.environ.get("BREAK") == "particle" and p == k2b.HARD[5]:
        odd = 1e-2
    light = np.array([np.interp(angles, k2b.ANGLES, v) for v in light])
    return k2b.parted([max(ext, sca), sca, 0.0, odd, 1e-14, took, 0], light, angles)


k2b.stands, k2b.end, k2b.run, k2b.k2.gathered = known, passed, run, stored
k2b.HOURS = 5000  # far more tries are made up here than a solver needs; that the budget stops the run was seen in CI 51698743062
if __name__ == "__main__":
    getattr(k2b, {"list": "listed"}.get(sys.argv[1], sys.argv[1]))(*sys.argv[2:])
