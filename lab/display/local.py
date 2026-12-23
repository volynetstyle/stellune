"""The place's own field instead of the whole eye's: which pool can serve a small disc, a magnified one and a dim one?
Synthetic discs with a wide sea (half the light) and small ones. No frame, no witness, no eclipse. It chooses nothing by itself.

  F(place) = g*L^(p+1) / g*L^p     the light around the place, weighted by the light itself; g a Gaussian of sigma on the retina;
                                   "wide": or the same mean over the whole field, if that is brighter
  A(place) = max(M, F/q)           what the place is adapted to
  shown    = max(min(L, c M) key(M)/M, L key(A)/A)
The first answer is the eye's to its surroundings, which saturates at c times them; the second is the place's own. Both never
fall as L rises, so in one place more light is never shown darker. Where F <= q M it is today's exposure, for every L.

Run:  <venv>/python -I lab/display/local.py
"""
import itertools
import json
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import numpy as np

spec = spec_from_file_location("feasible", Path(__file__).with_name("feasible.py"))
law = module_from_spec(spec)
spec.loader.exec_module(law)
key, code = law.key, law.code
N = 256


def shown(L, F, M, q, c):
    A = np.maximum(F / q, M)
    return np.maximum(np.minimum(L, c * M) * (key(M) / M), L * (key(A) / A))


def disc(radius, lit, sky, crescent=False):
    """A field six radii wide; returns light, the mask of the disc's lit part, degrees per cell."""
    step = 6 * radius / N
    y, x = (np.mgrid[:N, :N] - N / 2 + 0.5) * step / radius
    on = x * x + y * y < 1
    if crescent:
        on &= x > 0.8 * np.sqrt(np.maximum(1 - y * y, 0))
    albedo = np.ones((N, N))
    if not crescent:
        albedo[(x + 0.35) ** 2 + (y - 0.2) ** 2 < 0.2] = 0.5
        for cx, cy in ((0.5, 0.4), (0.45, -0.3), (0.1, -0.6)):
            albedo[(x - cx) ** 2 + (y - cy) ** 2 < 0.02] = 0.6
    light = np.where(on, albedo, 0.0)
    light *= lit / max(light[on].mean(), 1e-9)
    # The eye's veil, CIE 146 as in display.wgsl: from the whole disc and at its true size, whatever the magnification.
    true = 6 * 0.26 / N
    d = np.fft.fftfreq(2 * N, 1 / (2 * N)) * true
    i = 1 / np.sqrt(d[:, None] ** 2 + d[None] ** 2 + 0.01)
    kernel = np.fft.rfft2(((10 * i + 5.13) * i + 0.0513) * i)
    veil = np.fft.irfft2(np.fft.rfft2(light, (2 * N, 2 * N)) * kernel, (2 * N, 2 * N))[:N, :N] * np.radians(true) ** 2
    return light + sky + np.maximum(veil, 0), on, step


def pool(L, step, sigma, p):
    f = np.fft.rfft2
    w = np.hypot(*(np.meshgrid(np.fft.fftfreq(2 * N), np.fft.rfftfreq(2 * N), indexing="ij")))
    g = np.exp(-2 * (np.pi * w * sigma / step) ** 2)
    pad = lambda a: np.pad(a, ((0, N), (0, N)), mode="symmetric")
    conv = lambda a: np.fft.irfft2(f(pad(a)) * g, (2 * N, 2 * N))[:N, :N]
    scale = L.max()
    a = conv((L / scale) ** (p + 1))
    b = conv((L / scale) ** p)
    return scale * np.clip(a / np.maximum(b, 1e-300), 0, 1)


def place(L, step, sigma, p, wide):
    F = pool(L, step, sigma, p)
    a = L / L.max()
    return np.maximum(F, L.max() * (a ** (p + 1)).sum() / (a**p).sum()) if wide else F


def contrast(y, on):
    a, b = np.percentile(y[on], [10, 90])
    return a / b


tone = lambda y: y * (1 + y / 144) / (1 + y)
views = {  # radius on the retina, lit cd/m², sky = M, crescent
    "full, naked eye": (0.26, 3000, 0.03, False), "full, 5 deg": (5, 3000, 0.03, False), "full, 15 deg": (15, 3000, 0.03, False),
    "half light 1000, naked eye": (0.26, 1000, 0.03, False), "crescent 300 in twilight 3": (0.26, 300, 3.0, True),
    "crescent 300, 5 deg": (5, 300, 3.0, True), "crescent 100 in twilight 3": (0.26, 100, 3.0, True),
}
fields = {n: (*disc(r, lit, sky, c), lit, sky, c) for n, (r, lit, sky, c) in views.items()}
rows = []
for sigma, p, wide in itertools.product((0.5, 1, 2, 5, 20), (1, 2, 4), (False, True)):
    pools = {n: place(f[0], f[2], sigma, p, wide) for n, f in fields.items()}
    for q, c in itertools.product((3.106, 3.5, 4.0, 4.5), (1.5, 2, 3)):
        r = {"sigma": sigma, "p": p, "wide": wide, "q": q, "c": c}
        for n, (L, on, step, lit, sky, thin) in fields.items():
            old = L * law.today(1.0, lit, sky)  # today's exposure of the disc
            new = shown(L, pools[n], sky, q, c)
            r[n] = round(float(code(new)[on].mean() - code(old)[on].mean()), 1)
            if not thin:
                r[n + ", contrast"] = round(float(contrast(tone(new), on) / contrast(tone(old), on) - 1), 3)
        r["worst level"] = max(abs(r[n]) for n in views)
        r["worst contrast"] = max(abs(v) for n, v in r.items() if n.endswith(", contrast"))
        rows.append(r)
rows.sort(key=lambda r: max(r["worst level"] / 5, r["worst contrast"] / 0.05))
best = rows[0]
sweep = []
for step10 in np.linspace(0, 5, 26):  # gate 3 on the best of them, naked eye and magnified
    row = [round(float(-step10), 1)]
    for radius in (0.26, 5):
        L, on, step = disc(radius, 3000 * 10**-step10, 0.03)
        y = shown(L, place(L, step, best["sigma"], best["p"], best["wide"]), 0.03, best["q"], best["c"])
        row += [round(float(y[on].mean()), 4), bool(y[on].mean() > 0.03 * key(0.03) / 0.03)]
    sweep.append(row)
falls = [bool(all(a[c] >= b[c] for a, b in zip(sweep, sweep[1:]))) for c in (1, 3)]
out = {"best five": rows[:5], "passing": sum(r["worst level"] <= 5 and r["worst contrast"] <= 0.05 for r in rows), "of": len(rows),
       "best by pool (1 = both gates just met)": {f"{s}/{p}{'/wide' * w}": round(min(max(r["worst level"] / 5, r["worst contrast"] / 0.05) for r in rows if (r["sigma"], r["p"], r["wide"]) == (s, p, w)), 2)
                        for s, p, w in itertools.product((0.5, 1, 2, 5, 20), (1, 2, 4), (False, True))},
       "dim sweep of the best: log light, naked eye shown, over the sky, 5 deg shown, over the sky": sweep, "never rises": falls}
Path(__file__).with_name("local.json").write_text(json.dumps(out, indent=1), newline="\n")
halo = {}
for c in (1.5, 2, 3):  # the glow beside a full Moon to the naked eye: no gate looks at it
    y = shown(np.array([0.03, 0.3, 3, 30]), 3500.0, 0.03, best["q"], c)
    halo[c] = [round(float(v)) for v in code(y)]
out["code of 0.03 (sky) / 0.3 / 3 / 30 cd/m2 beside a full Moon, by c"] = halo
Path(__file__).with_name("local.json").write_text(json.dumps(out, indent=1), newline="\n")
print("----")
print("halo", halo, "today: sky", round(float(code(key(0.03)))), "+ 0 / 5 / 32 of glare")
for r in rows[:3]:
    print(json.dumps(r))
print(out["passing"], "of", out["of"], out["best by pool (1 = both gates just met)"], "never rises", falls)
for s in sweep[::3]:
    print(s)
