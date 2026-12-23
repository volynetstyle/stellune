"""Which causal laws of a place's exposure can meet CONTRACT.md's gates at all? Arithmetic on uniform patches only: no frame,
no witness, no eclipse. It chooses nothing by itself.

T = key(A) / A for all the light of a place; A is the luminance it is adapted to. M: the eye's state now (the surroundings).
  one state      A = M
  pooled place   A = max(M, R / q), R the mean light around the place, whose own shades it therefore follows
  two states     A goes from M to F / q as the place's light goes from q M to F / 4, in logarithms; F is the light-weighted
                 mean of the whole retinal image (its history), so the disc has one exposure
q is set by one number of today's display: the full Moon, 3000 cd/m², is exposed to 1.5.

Run:  <venv>/python -I lab/display/feasible.py
"""
import json
from pathlib import Path

import numpy as np


def key(l):
    x = np.clip((np.log10(np.maximum(l, 1e-6)) + 3.5) / (np.log10(50) + 3.5), 0, 1)
    return 0.035 * (0.18 / 0.035) ** x * np.maximum(l / 50, 1) ** (1 / 3)


def code(y):
    v = np.clip(y * (1 + y / 144) / (1 + y), 0, 1)
    return 255 * np.where(v <= 0.0031308, 12.92 * v, 1.055 * v ** (1 / 2.4) - 0.055)


Q = (1.5 / 0.18 * (50 / 3000) ** (1 / 3)) ** 1.5
today = lambda L, mean, M: L * np.minimum(key(M) / M, 5e-4 * (3000 / np.maximum(mean, 50)) ** 0.75)
one = lambda L, mean, M: L * key(M) / M


def pooled(L, mean, M):  # a shade wider than the pool: R = L
    A = np.maximum(M, L / Q)
    return L * key(A) / A


def two(L, mean, M):
    top = np.maximum(mean / Q, M)
    lo, hi = np.log(Q * M), np.log(np.maximum(mean / 4, Q * M * 1.0001))
    t = np.clip((np.log(np.maximum(L, 1e-9)) - lo) / (hi - lo), 0, 1)
    A = np.exp(np.log(M) + t * np.log(top / M))
    return L * key(A) / A


laws = {"today": today, "one state": one, "pooled place": pooled, "two states": two}
out = {"q": Q}
print("q", round(Q, 3))
for name, f in laws.items():
    r = {}
    for L, M in ((3000, 0.03), (1000, 0.03), (300, 0.03), (300, 3.0), (100, 3.0), (3000, 3000.0)):
        r[f"mean code, {L} cd/m2, eye at {M}"] = round(float(code(f(np.array(1.0 * L), 1.0 * L, M))), 1)
    a, b = (float(f(np.array(3000 * s), 3000.0, 0.03)) for s in (0.6, 1.2))
    r["contrast of a wide sea, light 0.500"] = round(a / b, 3)
    dim = 3000.0 * 10 ** -np.linspace(0, 5, 501)
    shown = f(dim, dim, 0.03)
    r["dim sweep: worst rise as light falls"] = round(float(max(0, (shown[1:] / shown[:-1] - 1).max())), 4)
    sky = 0.03 * key(0.03) / 0.03
    r["dim sweep: lighter than the sky while twice its light"] = bool((shown[dim >= 0.06] > sky).all())
    within = np.geomspace(0.03, 3000, 2000)  # one image: from the sky through the glare to the disc
    y = f(within, 3000.0, 0.03)
    r["one image: worst fall as light rises"] = round(float(max(0, (1 - y[1:] / y[:-1]).max())), 5)
    r["code of glare of 0.3 / 3 / 30 cd/m2"] = [round(float(code(f(np.array(v), 3000.0, 0.03))), 0) for v in (0.3, 3.0, 30.0)]
    out[name] = r
    print(name)
    for k, v in r.items():
        print("   ", k, v)
Path(__file__).with_name("feasible.json").write_text(json.dumps(out, indent=1), newline="\n")
