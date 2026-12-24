"""The arithmetic of tmatrix.rs against exact fractions: PREREGISTRATION.md, amendment 8.

usage: digits.py <tmatrix> [count]

Sums, products, inverses and roots of random numbers at every level, half of the pairs almost cancelling, one number at a time and
four side by side. The error is taken over the larger operand (a sum), the product, or one (inverse and root).
"""

import struct
import subprocess
import sys
from fractions import Fraction

PARTS = dict(pairs=2, fours=4, sixes=6)
GATES = dict(pairs=1e-30, fours=1e-61, sixes=1e-90)

if __name__ == "__main__":
    text = subprocess.run([sys.argv[1], "digits", *(sys.argv[2:] or ["2000"])], check=True, capture_output=True, text=True).stdout
    worst, seen, crossed = {}, {}, {}
    for line in text.splitlines():
        level, what, *bits = line.split()
        n = PARTS[level]
        doubles = [struct.unpack(">d", bytes.fromhex(b))[0] for b in bits]
        a, b, r = (sum(map(Fraction, doubles[k * n : (k + 1) * n])) for k in range(3))
        off = dict(
            sum=lambda: abs(a + b - r) / max(abs(a), abs(b)),
            product=lambda: abs(a * b - r) / abs(a * b),
            inverse=lambda: abs(a * r - 1),
            root=lambda: abs(r * r - a * a) / (a * a),
        )[what]()
        key = level, what
        worst[key], seen[key] = max(worst.get(key, 0), off), seen.get(key, 0) + 1
        # parts of a result must not overlap: each at most an ulp of the one before
        part = doubles[2 * n :]
        crossed[level] = crossed.get(level, 0) + any(abs(y) > abs(x) * 2**-51 for x, y in zip(part, part[1:]) if x)
    good = len(worst) == 12
    for (level, what), off in worst.items():
        ok = off <= GATES[level]
        good &= ok
        print(f"{level:6} {what:8} {seen[level, what]:6} numbers, worst {float(off):.1e}  gate {GATES[level]:.0e}  {'ok' if ok else 'FAILS'}")
    print("results with parts that overlap:", crossed)
    print("the arithmetic:", "passed" if good else "NOT passed")
    sys.exit(not good)
