"""Reference of LAW.md in Float64, with the synthetic light it was tried on. L: all the light of a pixel, cd/m2; CSS px = target px.

  e = (L/M - 2)+ of every pixel, averaged over cells of 4 px
  D = g*e,  F = g*(e L)/g*e          g: the meter's pooling Gaussian, cut at 3 sigma; F mixed with the whole field's by magnification
  A = max(M, min(max(V, F/q ramp(D/F)), TOP))      V: the light around, summed with the eye's scatter (CIE 146)
  shown = L K/M up to 2M, beyond max(2K, K + T (L - M)),  K = key(M), T = min(K/M, key(A)/A)
"""

import numpy as np
PX = 2 * np.degrees(np.arctan(0.5 / (96 * 28)))
POOL = 10**-0.781367 / PX      # px, the meter's pooling

def key(l):
    x = np.clip((np.log10(np.maximum(l, 1e-6)) + 3.5) / (np.log10(50) + 3.5), 0, 1)
    return 0.035 * (0.18 / 0.035) ** x * np.maximum(l / 50, 1) ** (1 / 3)
def place_key(A, M):
    top = np.maximum(M, 50.0)
    return key(np.minimum(A, top)) * np.maximum(A / top, 1) ** 0.25
tone = lambda y: np.clip(y * (1 + y / 144) / (1 + y), 0, 1)
def code(y):
    v = tone(y); return 255 * np.where(v <= 0.0031308, 12.92 * v, 1.055 * v ** (1 / 2.4) - 0.055)
def block(a, n):
    h, w = (v // n * n for v in a.shape); return a[:h, :w].reshape(h // n, n, w // n, n).mean((1, 3))
def spread(a, n, shape):  # bilinear between the cells' centres
    h, w = a.shape; y = np.clip((np.arange(shape[0]) + .5) / n - .5, 0, h - 1); x = np.clip((np.arange(shape[1]) + .5) / n - .5, 0, w - 1)
    i, j = np.minimum(y.astype(int), h - 2), np.minimum(x.astype(int), w - 2); u, v = (y - i)[:, None], (x - j)[None]
    return (a[i][:, j] * (1 - u) + a[i + 1][:, j] * u) * (1 - v) + (a[i][:, j + 1] * (1 - u) + a[i + 1][:, j + 1] * u) * v

# ---- the law
def gauss(n, s):  # as meter.wgsl: ends at 3 sigma, weights renormalised at the frame edge
    d = np.arange(n)[:, None] - np.arange(n)[None]; g = np.exp(-.5 * (d / s) ** 2) * (np.abs(d) <= np.ceil(3 * s)); return g / g.sum(1, keepdims=True)
def pool(a, s): return gauss(a.shape[0], s) @ a @ gauss(a.shape[1], s).T

OPT = dict(q=4.4, s0=0.03, s1=0.05, top=8000.0, cell=4)
def adapted(L, M, V=0.0, share=1.0, parts=False, **o):
    o = {**OPT, **o}; n = o["cell"]; s = POOL / n; l = L / M; e = np.maximum(l - 2, 0)
    e1, e2 = block(e, n), block(e * e, n); D = pool(e1, s); F = pool(e2, s) / np.maximum(D, 1e-30) + 2
    if share < 1: F = np.exp(share * np.log(np.maximum(F, 1)) + (1 - share) * np.log(e2.sum() / max(e1.sum(), 1e-30) + 2))
    t = np.clip((D / F - o["s0"]) / (o["s1"] - o["s0"]), 0, 1); O = spread(F / o["q"] * t, n, L.shape)
    A = M * np.maximum(np.minimum(np.maximum(O, V / M), max(o["top"] / M, 1)), 1)
    return (A, spread(F, n, L.shape) * M, spread(D / F, n, L.shape), spread(t, n, L.shape)) if parts else A
def shown(L, A, M):
    K = key(M); T = np.minimum(place_key(A, M) / A, K / M)
    return np.where(L <= 2 * M, L * K / M, np.maximum(2 * K, K + T * (L - M)))

# ---- synthetic light
def stray(t2):
    i = 1 / np.sqrt(t2 + 0.01); return ((10 * i + 5.128) * i + 0.0513) * i + 0.00125
def grid(n, m=None):
    y, x = np.mgrid[:n, : m or n].astype(float); return x - ((m or n) - 1) / 2, y - (n - 1) / 2
def moon(shape, R, lit, k=None, at=(0.0, 0.0), sea=True):
    x, y = grid(*shape); x, y = (x - at[0]) / R, (y - at[1]) / R; o = (np.arange(4) - 1.5) / 4 / R; out = np.zeros(shape); ref = 0
    for i in o:
        for j in o:
            X, Y = x + i, y + j; z2 = 1 - X * X - Y * Y; z = np.sqrt(np.maximum(z2, 0))
            if k is None: s = np.where(z2 > 0, np.where((X + .35) ** 2 + (Y - .2) ** 2 < .2, .55, 1.0) if sea else 1.0, 0)
            else:
                c = 2 * k - 1; mu = X * np.sqrt(1 - c * c) + z * c; s = np.where((z2 > 0) & (mu > 0), mu / np.maximum(mu + z, 1e-6), 0)
            out += s / 16
    if k is None: norm = 1 - .45 * .2 if sea else 1.0
    else:
        X, Y = grid(801); X, Y = X / 400, Y / 400; z2 = 1 - X * X - Y * Y; z = np.sqrt(np.maximum(z2, 0)); c = 2 * k - 1; mu = X * np.sqrt(1 - c * c) + z * c
        norm = np.where((z2 > 0) & (mu > 0), mu / np.maximum(mu + z, 1e-6), 0).sum() / 400**2 / (np.pi * k)
    return out * lit / norm
def lunar_veil(shape, R, scale, E, light=None, at=(0.0, 0.0)):
    """As display.wgsl: near the drawn disc its own pattern at true size, far away the true angle. scale: sky degrees along a pixel."""
    x, y = grid(*shape); d = np.hypot(x - at[0], y - at[1]); far = E * stray((d * scale) ** 2); dist = d * .26 / R
    q = np.linspace(0, 2 * np.pi, 24, endpoint=False); near = 0
    for rr in (.35, .75):  # a uniform disc is close enough for what surrounds it
        for u in q[::2]: near = near + E / 24 * stray(((x - at[0]) * .26 / R - .26 * rr * np.cos(u)) ** 2 + ((y - at[1]) * .26 / R - .26 * rr * np.sin(u)) ** 2)
    m = np.clip((dist - 4 * .26) / (4 * .26), 0, 1); m = m * m * (3 - 2 * m); return near * (1 - m) + far * m
def mean_lit(k, T):
    al = np.degrees(np.arccos(2 * k - 1)); m = -12.73 + .026 * al + 4e-9 * al**4
    return 2.54e-6 * 10 ** (-.4 * m) / (np.pi * np.radians(.26) ** 2 * k) * T
def star(shape, lux, scale, at=(0.0, 0.0)):
    x, y = grid(*shape); a2 = (1.6 * .98073) ** 2; o = (np.arange(5) - 2) / 5
    return lux * sum(2 / (np.pi * a2 * (1 + ((x - at[0] + i) ** 2 + (y - at[1] + j) ** 2) / a2) ** 3) for i in o for j in o) / 25 / np.radians(scale) ** 2
lux = lambda mag: 2.54e-6 * 10 ** (-.4 * mag)
OMEGA = np.pi * np.radians(.26) ** 2
