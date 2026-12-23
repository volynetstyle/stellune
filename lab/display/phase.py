"""Gate 1's crescent frames as they are (lit fraction 0.109, the Moon at 11 degrees): level (codes) and contrast (%) against today, by q and the ramp's end.
Naked eye at five places on the pixel grid. Run:  <venv>/python -I phase.py
"""
import sys; from pathlib import Path; sys.path.insert(0, str(Path(__file__).parent))
from law import *
def row(R, shape, k, T, S, at, part=.25):
    mag = R / 12.2; share = min(1, mag**-2); lit = mean_lit(k, T); light = moon(shape, R, lit, k, at); E = lit * k * OMEGA; V = lunar_veil(shape, R, .0417 if mag == 1 else .0213 / mag, E, at=at); L = light + S + V
    M = float(np.exp(share * np.log(S) + (1 - share) * np.log(L).mean())); on = light > part * lit; old = S * key(M if mag == 1 else S) / (M if mag == 1 else S) + (light + V) * min(key(S) / S, 5e-4 * (3000 / max(lit, 50)) ** .75); con = lambda v: np.percentile(tone(v)[on], 10) / np.percentile(tone(v)[on], 90); out = {}
    for q in (4., 4.4, 5.):
        for s1 in (.05,):
            y = shown(L, adapted(L, M, V, share, q=q, s1=s1), M); out[q] = (code(y)[on].mean() - code(old)[on].mean(), 100 * (con(y) / con(old) - 1))
    return out
for T in (.3, .5):
    for S in (.3, 1., 3.):
        rows = [row(12.2, (128, 128), .109, T, S, at) for at in ((0., 0.), (.5, 0.), (0., .5), (1.3, 2.1), (2., 1.))]; z = row(62., (720, 1280), .109, T, S, (0., 0.))
        print(f"T {T} S {S} | evening " + "  ".join(f"q{q}: {min(r[q][0] for r in rows):+.1f}..{max(r[q][0] for r in rows):+.1f} contrast {min(r[q][1] for r in rows):+.1f}..{max(r[q][1] for r in rows):+.1f}" for q in rows[0]) + " | crescent " + "  ".join(f"q{q}: {z[q][0]:+.1f} {z[q][1]:+.1f}" for q in z))
