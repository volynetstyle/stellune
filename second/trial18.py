"""The 288 digits of the solver against exact fractions, as tools/k2.py does for the 224; and a particle whose control lacked digits at 224.

usage: trial18.py <solver> <out> [count]
"""

import struct
import subprocess
import sys
from fractions import Fraction
from pathlib import Path

sys.path[:0] = [str(Path("lab/aerosol").resolve()), str(Path("lab/aerosol/tools").resolve())]
from kernel import say


def digits(program, out, count="2000"):
    exact = lambda words: sum((Fraction(struct.unpack(">d", bytes.fromhex(q))[0]) for q in words), Fraction(0))
    text = subprocess.run([program, "trial18", count], check=True, capture_output=True, text=True).stdout
    worst, short = {}, 0

    def note(key, off):
        worst[key] = max(worst.get(key, Fraction(0)), off)

    for line in text.splitlines():
        level, what, *w = line.split()
        if level == "products":
            parts, points, keep, bad = int(what), int(w[0]), int(w[1]), int(w[2])
            at = 3 + 2 * points * 16 * parts
            v, r = [exact(w[i : i + parts]) for i in range(3, at, parts)], w[at:]
            a, b, short = v[: 8 * points], v[8 * points :], short + bad
            assert parts == 18 and len(r) == 48 * 7, line[:40]
            for i in range(4):
                for j in range(12):
                    whole = sum(a[(q * points + g) * 4 + i] * b[(q * points + g) * 12 + j] for q in range(2) for g in range(points))
                    note("products of 18 doubles, over what is asked", abs(exact(r[(i * 12 + j) * 7 :][:7]) - whole) * 2**keep / abs(whole))
        else:
            a, b, r = (exact(w[i : i + 18]) for i in range(0, len(w), 18))
            off = dict(sum=lambda: abs(a + b - r) / max(abs(a), abs(b)), product=lambda: abs(a * b - r) / abs(a * b), inverse=lambda: abs(a * r - 1), root=lambda: abs(r * r - a * a) / (a * a))
            note(f"{level}, {what}", off[what]())
    assert len(worst) == 5, sorted(worst)
    for key, v in worst.items():
        say(out, f"arithmetic: {key}", float(v) if v > Fraction(1, 10**300) else 0.0, 8 if "products" in key else 1e-275)
    say(out, "arithmetic: products that ended without their digits", short, 0)


if __name__ == "__main__":
    digits(*sys.argv[1:])
