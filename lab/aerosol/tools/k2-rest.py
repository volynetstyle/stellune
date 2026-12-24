"""K2, amendment 3: the runs of the sixty drawn particles, which had ended without a result. k2.py solves them and stays as it was frozen.

Their size is a number of NumPy's, and k2.py writes it for the solver as NumPy 2 spells it, np.float64(129.69), which the solver cannot read.
Here the same number is handed over as Python's own. Which particles and which runs is taken from k2.py.

usage: k2-rest.py <solver> <number> <of> <out>
"""

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import k2

solver, number, of, out = sys.argv[1:]
rest = sorted(((tuple(float(v) for v in p), run) for p in k2.particles()[1] for run in k2.RUNS), key=lambda j: (-k2.cost(*j), j))
assert len(set(rest)) == 240 and set(rest) <= set(k2.jobs())
k2.dealt = lambda hand, hands: (rest[hand::hands], None)
k2.hands(solver, number, of, out)
why = np.load(Path(out) / f"hands{int(number)}.npz")["why"]
sys.exit(f"{why.size} runs without a result" if why.size else 0)
