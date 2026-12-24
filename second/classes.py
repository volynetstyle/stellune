"""K2, before the second table: how many digits the elimination really loses, from stored particles. Where light is absorbed, too few
waves leave next to nothing in the reciprocity, so what is left is the digits. It decides nothing; nothing is solved.

usage: classes.py <dev.npz>
"""

import sys

import numpy as np

t = np.load(sys.argv[1])["particles"]  # n k ratio x waves lost ext sca energy reciprocity forward took short
n, k, ratio, x, waves, lost, energy, odd, took = t[:, 0], t[:, 1], t[:, 2], t[:, 3], t[:, 4], t[:, 5], t[:, 8], t[:, 9], t[:, 11]
edges = 0, 28, 45, 64, 96, 1e9
names = "32/32", "64/32", "64/48", "96/48", "160/80"
level = np.searchsorted(edges[1:-1], lost, "right")
bins = 0, 100, 125, 150, 175, 200, 225, 250, 275, 300, 1000
for title, use in (("light is absorbed, k from 0.003 on", k >= 0.003), ("nothing or little is absorbed, k up to 0.001", k <= 0.001)):
    print(f"\n{title}: particles; median and largest log10 of the reciprocity; how many beyond 1e-10, 1e-8, 1e-6, 1e-3, by digits (functions/elimination) and waves")
    for a, name in enumerate(names):
        for lo, hi in zip(bins, bins[1:]):
            here = use & (level == a) & (waves >= lo) & (waves < hi)
            if here.any():
                v = np.log10(np.maximum(odd[here], 1e-30))
                print(f"  {name:>7} {lo:4}-{hi:<4} {here.sum():5}  {np.median(v):6.1f} {v.max():6.1f}  " + " ".join(f"{(v > q).sum():4}" for q in (-10, -8, -6, -3)))
print("\nabsorbing and beyond 1e-9, not 64/32: n k ratio x waves lost log10(reciprocity)")
for i in np.lexsort((x, ratio)):
    if k[i] >= 0.003 and level[i] != 1 and odd[i] > 1e-9:
        print(f"  {names[level[i]]:>7} {n[i]:.4f} {k[i]:.4g} {ratio[i]:.3f} {x[i]:.1f} {waves[i]:.0f} {lost[i]:.1f} {np.log10(odd[i]):.1f}")
print("\nnothing absorbed and beyond 1e-6, not 64/32: n k ratio x waves lost log10(reciprocity) log10(energy); the longest radius times n, less the waves; seconds")
for i in np.lexsort((x, ratio)):
    if k[i] < 0.003 and level[i] != 1 and odd[i] > 1e-6:
        long = x[i] * max(ratio[i] ** (2 / 3), ratio[i] ** (-1 / 3))
        print(f"  {names[level[i]]:>7} {n[i]:.4f} {k[i]:.4g} {ratio[i]:.3f} {x[i]:.1f} {waves[i]:.0f} {lost[i]:.1f} {np.log10(odd[i]):.1f} {np.log10(max(energy[i], 1e-30)):.1f}; {n[i] * long - waves[i]:+.0f}; {took[i]:.0f}")
