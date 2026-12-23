"""law.py on synthetic fields: levels and contrast of discs, points, the glow and what is seen in it, the Sun, dusk. No frame, no witness, no eclipse.
Run:  <venv>/python -I trial.py naked|zoom|points|field|sky
"""
import sys; from pathlib import Path; sys.path.insert(0, str(Path(__file__).parent))
from law import *
what = sys.argv[1]
def scene(shape, R, scale, k, T, S, at=(0., 0.)):
    lit = mean_lit(k or .998, T); light = moon(shape, R, lit, k, at); E = lit * (k or 1) * OMEGA; V = lunar_veil(shape, R, scale, E, at=at); return lit, light, V, E / OMEGA, light + S + V
def today(S, lV, lit, M): return S * key(M) / M + lV * min(key(M) / M, 5e-4 * (3000 / max(lit, 50)) ** .75)
if what in ("naked", "zoom"):
    cases = [(None, .8, .03), (None, .35, .03), (.75, .7, .1), (.5, .6, .1), (.3, .6, .5), (.2, .6, .5), (.137, .55, .3), (.137, .55, 1.), (.137, .4, 3.), (.08, .5, .5), (.05, .4, 1.)] if what == "naked" else \
            [(None, .8, .03, 233), (None, .8, .03, 73), (.75, .7, .1, 73), (.5, .6, .1, 73), (.3, .6, .5, 73), (.137, .55, .5, 62), (.137, .4, 3., 62), (.05, .4, 1., 62)]
    for c in cases:
        k, T, S0 = c[:3]; R = 12.2 if what == "naked" else c[3]; shape = (160, 160) if what == "naked" else (720, 1280); mag = R / 12.2; share = min(1, mag**-2)
        lit, light, V, Ls, L = scene(shape, R, .0213 / mag, k, T, S0); M = S0 if what == "naked" else float(np.exp(share * np.log(S0) + (1 - share) * np.log(L).mean()))
        on = light > .25 * lit; old = today(S0, light + V, lit, S0); con = lambda v: np.percentile(tone(v)[on], 10) / np.percentile(tone(v)[on], 90); row = []
        for cc in (1.,):
            for q in (4.4,):
                y = shown(L, adapted(L, M, V, share, q=q), M); row.append(f"c{cc:.0f} q{q}: {code(y)[on].mean() - code(old)[on].mean():+5.1f} {100 * (con(y) / con(old) - 1):+5.1f}%")
        A, F, a, t = adapted(L, M, V, share, parts=True)
        print(f"R {R:5} k {k or 1:5} lit {lit:5.0f} S {S0:4} M {M:6.3g} today {code(old)[on].mean():5.1f} F/lit {np.median(F[on]) / lit:.2f} share {np.median(a[on]):.3f} t {np.median(t[on]):.2f} | " + "  ".join(row))
if what == "points":
    for M, label in ((3e-4, "moonless"), (.03, "moonlit"), (1., "dusk")):
        for sc in (.139, .0213):
            for mag in (-4.4, -2.5, -1.46, 0):
                r = []
                for d in ((0, 0), (1, 1), (1, 0)):
                    L = star((128, 128), lux(mag), sc, d) + M; A, F, a, t = adapted(L, M, parts=True); y = shown(L, A, M); old = L * key(M) / M
                    white = lambda v: np.sqrt((code(v) > 200).sum() / np.pi); r.append(f"share {a[64, 64]:.3f} A/M {A.max() / M:5.2f} r200 {white(old):.1f}->{white(y):.1f}")
                print(f"{label:9s}{sc:6} {mag:5} ", " | ".join(r))
    for M0, lab in ((3e-4, "moonless"), (.03, "moonlit"), (3., "dusk")):
        for name, Ls, k in (("Jupiter", 3500., None), ("Venus .5", 3.0e4, .5), ("Saturn", 900., None)):
            out = []
            for d in (2, 4, 6, 8, 12, 20, 40, 100, 200):
                n = 320; light = moon((n, n), d / 2, Ls, k, sea=False); L = light + M0; f = 720 * 1280; M = float(np.exp((np.log(L).sum() + (f - n * n) * np.log(M0)) / f)); y = shown(L, adapted(L, M, share=0.), M); on = light > .5 * Ls
                la = (L**2).sum() / (L.sum() + (f - n * n) * M0); w = min(1, d / 22); Mo = float(np.exp(w * np.log(max(la, M0)) + (1 - w) * np.log(M0))); out.append(f"{d}: {code(L * key(Mo) / Mo)[on].mean():.0f}->{code(y)[on].mean():.0f}")
            print(lab, name, "disc px: today(about)->law", out)
if what == "field":
    for sc, name in ((.0213, "1:1"), (.097, "fov 70")):
        shape = (240, 900); M = .03; at = (-380., 0.); lit, light, V, Ls, L = scene(shape, 12.2, sc, None, .8, M, at); row = 120; x0 = 450 - 380; old = today(M, light + V, lit, M)
        for cc in (1.,):
            y = shown(L, adapted(L, M, V), M); print(name, "c", cc, "px: L/M today->law", [(p, round(float(L[row, x0 + p] / M), 1), round(float(code(old[row, x0 + p]))), round(float(code(y[row, x0 + p])))) for p in (14, 17, 20, 23, 26, 30, 34, 38, 45, 60, 80, 100, 150, 200, 300, 400)])
            for mag, who in ((-4.4, "Venus"), (-2.5, "Jupiter"), (0, "0 mag"), (2, "2 mag")):
                out = []
                for p in (30, 60, 100, 200):
                    l = L + star(shape, lux(mag), sc, (at[0] + p + .5, .5)); y1 = shown(l, adapted(l, M, V), M); ring = [round(float(code(y1[row, x0 + p + u]))) for u in (6, 12, 24)]; out.append(f"{p}px {code(y1[row, x0 + p]):.0f} beside {ring} glow {code(y[row, x0 + p]):.0f}")
                print("  ", who, out)
    for R, shape in ((12.2, (160, 160)), (73, (360, 640))):
        mag = R / 12.2; share = min(1, mag**-2); S0 = .03; lit, light, V, Ls, L = scene(shape, R, .0213 / mag, None, .8, 0.); on = light > .25 * lit; rows = []
        for x in np.linspace(0, 5, 26):
            l = L * 10**-x + S0; M = float(np.exp(share * np.log(S0) + (1 - share) * np.log(l).mean())); y = shown(l, adapted(l, M, V * 10**-x, share), M); rows.append((y[on].mean(), y[2, 2], l[on].mean() / l[2, 2]))
        y, s, r = np.array(rows).T; print("dim", R, "largest step", round((y[1:] / y[:-1] - 1).max(), 4), "lighter than the sky:", bool((y > s)[r >= 2].all()), [round(float(code(v))) for v in y[::5]], "sky", [round(float(code(v))) for v in s[::5]])
if what == "sky":
    shape = (160, 1280); sc = .097; x, y = grid(*shape)
    for name, M, E in (("noon", 4000., 1e5), ("low", 700., 1.2e4), ("setting", 300., 1e3), ("last light", 200., 100.)):
        th = np.hypot(x, y) * sc; S = M * (1 + .5 * np.exp(-np.abs(y) * sc / 8)) + E * .35 * .5 / (4 * np.pi) * 30 * np.exp(-th / 4) * .3; Lsun = E / OMEGA; light = np.where(np.hypot(x, y) < .26 / sc, Lsun, 0.); V = E * stray(th**2); L = S + light + V; old = L * key(M) / M
        for cc in (1.,):
            y1 = shown(L, adapted(L, M, V), M); prof = code(y1[80, 640:]); print(name, "c", cc, "deg today->law", [(round(p * sc, 1), round(float(code(old[80, 640 + p]))), round(float(prof[p]))) for p in (4, 10, 20, 31, 41, 62, 82, 103, 155, 206)], "outward rise", round(float((prof[1:] - np.minimum.accumulate(prof)[:-1]).max()), 2))
    shape = (480, 640); x, y = grid(*shape)
    for name, sc, M, low, k, T in (("evening, fov 30", .0417, .6, 6., .137, .4), ("deep", .0417, .05, 15., .137, .4), ("bright dusk", .0417, 5., 5., .05, .4), ("deep, fov 70", .097, .05, 15., .137, .4)):
        el = (230 - y) * sc; S = M * (.5 + low * np.exp(-np.maximum(el, 0) / 6)) * np.where(el > 0, 1, .05); at = (-100., 230 - 10 / sc); lit = mean_lit(k, T); light = moon(shape, 12.2, lit, k, at); E = lit * k * OMEGA; V = lunar_veil(shape, 12.2, sc, E, at=at); L1 = S + light + V
        y0 = shown(S, adapted(S, M), M); y1 = shown(L1, adapted(L1, M, V), M); on = light > .25 * lit; j, i = int(320 + at[0]), int(240 + at[1]); o1 = today(S, light + V, lit, M)
        print(name, "sky/M by elevation: today->law", [(d, round(float(S[int(470 - d / sc), 600] / M), 1), round(float(code(S[int(470 - d / sc), 600] * key(M) / M))), round(float(code(y0[int(470 - d / sc), 600])))) for d in (1, 3, 6, 10, 15) if 470 - d / sc > 0])
        print("    crescent", round(float(code(o1)[on].mean()), 1), "->", round(float(code(y1)[on].mean()), 1), "| beside it at px, today, law without and with the Moon", [(p, round(float(code(o1[i, j + p]))), round(float(code(y0[i, j + p]))), round(float(code(y1[i, j + p])))) for p in (16, 24, 34, 47, 70, 100, 150, 250)])
