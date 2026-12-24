"""K2, a diagnosis after the verdict: which of the particles above x = 40 the solver got wrong, and what else would fail without them.
It decides nothing; k2.py and far.py are used as they were frozen.

usage: k2-bad.py <folder with all parts> <table made without the guard> <aeronet folder>
"""

import sys
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import far
import hybrid
import k1
import k2
import kernel
import truth


def bad(p, sums):
    """Beyond the gates that every particle has: reciprocity, straight on, energy where nothing is absorbed."""
    return sums[3] > 1e-3 or sums[4] > 1e-5 or (p[1] == 0 and sums[2] > 1e-3)


def main(folder, path, aeronet_folder):
    got, low, empty = k2.complete(folder)
    assert not empty
    of, sixty, ten = k2.particles()
    rule = [p for p, run in got if run == "rule"]
    size = {p: (k1.waves(p[0], p[2], p[3]), k1.lost(p[0], p[2], p[3])) for p in rule}
    wrong = {p for p in rule if bad(p, got[p, "rule"][0])}
    print(f"\nby the rule {len(rule)} particles, beyond the gates {len(wrong)}; by what they are for:", {what: f"{sum(what in of[p] for p in wrong if p in of)} of {sum(what in v for v in of.values())}" for what in ("table", "places", "half the step", "beyond")}, "drawn:", sum(p in wrong for p in sixty), "of 60, the ten:", sum(p in wrong for p in ten))
    if wrong:
        print("the smallest size among them", min(p[3] for p in wrong), "the fewest waves", min(size[p][0] for p in wrong))
    for name, i, edges in (("digits lost by the estimate", 1, (0, 14, 20, 24, 28, 30, 32, 34, 36, 38, 40, 42, 45, 50, 64, 96, 999)), ("waves", 0, (0, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 300, 400))):
        print(f"{name}: particles, beyond the gates, worst and median reciprocity")
        for lo, hi in zip(edges, edges[1:]):
            here = [p for p in rule if lo <= size[p][i] < hi]
            if here:
                odd = np.array([got[p, "rule"][0][3] for p in here])
                print(f"  {lo:>4}-{hi:<4} {len(here):5} {sum(p in wrong for p in here):5}  {np.nanmax(odd):8.1e} {np.nanmedian(odd):8.1e}")
    print("beyond the gates of the 56 indices, by shape and size (digits lost at 1.60)\n   ratio ", *(f"{x:11.1f}" for x in k2.HIGH))
    for r in sorted(hybrid.SHAPES[:, 0]):
        row = [[(float(n), float(k), float(r), float(x)) for n in hybrid.REAL for k in hybrid.IMAG] for x in k2.HIGH]
        print(f"  {r:.4f} ", *(f"{sum(p in wrong for p in q):4} ({k1.lost(1.60, r, x):4.0f})" for q, x in zip(row, k2.HIGH)))
    print("by real index:", *(f"{n:.2f}: {sum(p in wrong for p in of if p[0] == n and 'table' in of[p])}" for n in hybrid.REAL))
    some = np.array([got[p, "rule"][0] for p in rule if 28 <= size[p][1] < 45])
    print(f"particles with 28 to 45 lost: {len(some)}, hours of a thread {some[:, 5].sum() / 3600:.0f}; short {int((some[:, 6] > 0).sum())}")

    print("\nthe drawn ones that move beyond a gate, or are beyond one: reciprocity by the rule and with more digits; what the digits, the waves, the points change of any element")
    for p in sixty:
        a, b = got[p, "rule"], got[p, "digits"]
        moved = k2.change(b, a)[1], k2.change(a, got[p, "waves +2"])[1], k2.change(a, got[p, "points x1.5"])[1]
        if p in wrong or bad(p, b[0]) or moved[0] > 1e-6 or max(moved[1:]) > 1e-2:
            print(f"  n {p[0]} k {p[1]} ratio {p[2]} x {p[3]}: waves {size[p][0]}, lost {size[p][1]:.1f}; {a[0][3]:.1e} {b[0][3]:.1e}; {moved[0]:.1e} {moved[1]:.1e} {moved[2]:.1e}")
    print("with more digits the worst of the sixty: reciprocity", max(got[p, "digits"][0][3] for p in sixty), "energy", max((got[p, "digits"][0][2] for p in sixty if p[1] == 0), default=0))
    print("of the drawn ones that are within the gates, what more digits change at most:", max(k2.change(got[p, "digits"], got[p, "rule"])[1] for p in sixty if p not in wrong))
    for p in ten:
        print(f"  of the ten: n {p[0]} k {p[1]} ratio {p[2]:.4g} x {p[3]}: lost {size[p][1]:.0f}, short by the rule {int(got[p, 'rule'][0][6])}, in the control {int(got[p, 'digits'][0][6])}, change {k2.change(got[p, 'digits'], got[p, 'rule'])[1]:.1e}, reciprocity {got[p, 'rule'][0][3]:.1e}")

    # what does not hang on wrong particles
    t = truth.Spheroids(path)
    every = np.sort(np.concatenate([k2.X, *k2.BETWEEN]))
    (day, _), _ = k2.weights([k2.X, every], aeronet_folder)
    print("\nthe tail where the particles are right")
    for n, k in k2.ENDS:
        a, b, c = int(np.abs(k2.REAL - n).argmin()), int(np.abs(k2.IMAG - k).argmin()), int(np.abs(hybrid.IMAG - k).argmin())
        source = [x for x in k2.HIGH if any((n, float(q), float(r), float(x)) in wrong for q in hybrid.IMAG for r in hybrid.SHAPES[:, 0])]
        few = k2.solved(got, n, k2.SMALL)
        ours = [np.concatenate([own[a, b, k2.EXACT : k2.EXACT + 1], v[c]]) for own, v in zip((t.ext, t.sca, t.matrix), far.tail(k2.HIGH, few[2], n, hybrid.IMAG, k2.COMPACT, kernel.COMPACT))]
        exact = [np.concatenate(v) for v in zip(k2.mixed(got, n, k, k2.WHOLE), k2.mixed(got, n, k, k2.COMPACT, k2.SMALL))]
        p11 = k2.off(ours, exact)[2]
        light = t.matrix[a, b, :, 0].astype(float)
        part = day[:, :, k2.EXACT :] @ light[k2.EXACT :] / (day @ light)
        print(f"  {n} + {k}i; sizes it is made from with a wrong particle: {source}")
        for i, x in enumerate((*k2.WHOLE, *k2.COMPACT)):
            shapes = hybrid.SHAPES[:, 0] if i == 0 else kernel.COMPACT[:, 0]
            there = sum((n, k, float(r), float(x)) in wrong for r in shapes)
            made = part.max((0, 1)) * np.abs(p11[i])
            q = int(made.argmax())
            print(f"    x {x:.1f}: wrong {there} of {len(shapes)}; share x error at most {100 * made[q]:.2f} % at {k2.ANGLES[q]:g} deg; error at 170 175 177 178 179 180: " + " ".join(f"{100 * np.interp(v, k2.ANGLES, p11[i]):+.0f}" for v in (170, 175, 177, 178, 179, 180)) + f"; the largest below 170: {100 * np.abs(p11[i][k2.ANGLES < 170]).max():.0f} %")
        print("    share of the light in the tail, the largest of all days, at 0 3 10 30 90 150 170 175 178 180:", " ".join(f"{100 * np.interp(v, k2.ANGLES, part.max((0, 1))):.1f}" for v in (0, 3, 10, 30, 90, 150, 170, 175, 178, 180)))
    print("\nstraight lines between 179 and 180 degrees, exact sizes above 40: error in the middle, %, by size")
    last = k2.MIDDLE.size - 1
    for n, k in k2.JOINT:
        exact = k2.mixed(got, n, k, k2.HIGH, at=2)[2][:, 0, last]
        ends = k2.mixed(got, n, k, k2.HIGH)[2][:, 0, -2:]
        clean = [not any((n, k, float(r), float(x)) in wrong for r in hybrid.SHAPES[:, 0]) for x in k2.HIGH]
        print(f"  {n} + {k}i between {k2.ANGLES[-2]:g} and {k2.ANGLES[-1]:g}:", *(f"{x:.0f}:{100 * (np.sqrt(v[0] * v[1]) / e - 1):+.1f}{'' if ok else ' (wrong particles)'}" for x, v, e, ok in zip(k2.HIGH, ends, exact, clean)))


if __name__ == "__main__":
    main(*sys.argv[1:])
