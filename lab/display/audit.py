"""The candidate of LAW.md on what it was never asked about: stars, Venus, the Sun by day and at sunset, a twilight, stars beside the
Moon, a thin crescent. Synthetic fields in CSS pixels (1/47 degree on the retina). No frame, no witness, no eclipse.

The open question is what F sees of a small light. `rule`:
  pixel    every pixel counts with its own luminance
  blur s   the light is first averaged with a Gaussian of s degrees
  area n   a light smaller than the area a_c counts as if spread over it: F * min(1, (a / a_c)^n), a = (g*w)^2 / (g*w^2), w = L^4

Run:  <venv>/python -I lab/display/audit.py
"""
import json
from pathlib import Path

import numpy as np

PX = 2 * np.degrees(np.arctan(0.5 / (96 * 28)))  # degrees of a CSS pixel on the retina
SIGMA = 1 / PX
Q, C, P = 4.0, 2.0, 4


def key(l):
    x = np.clip((np.log10(np.maximum(l, 1e-6)) + 3.5) / (np.log10(50) + 3.5), 0, 1)
    return 0.035 * (0.18 / 0.035) ** x * np.maximum(l / 50, 1) ** (1 / 3)


def code(y):
    v = np.clip(y * (1 + y / 144) / (1 + y), 0, 1)
    return 255 * np.where(v <= 0.0031308, 12.92 * v, 1.055 * v ** (1 / 2.4) - 0.055)


def smooth(a, sigma):
    """A Gaussian of unit peak; nothing is past the edge."""
    n = int(np.ceil(6.5 * sigma))
    g = np.exp(-0.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    size = 2 ** int(np.ceil(np.log2(max(a.shape) + 2 * n + 1)))
    G = np.fft.rfft(g, size)
    for axis in (0, 1):
        b = np.fft.irfft(np.fft.rfft(a, size, axis=axis) * (G[:, None] if axis == 0 else G[None]), size, axis=axis)
        a = np.take(b, np.arange(n, n + a.shape[axis]), axis=axis)
    return a


def around(L, M, rule):
    kind, value = rule
    if kind == "blur":
        s = value / PX
        L = smooth(L, s) / (2 * np.pi * s * s)
    r = np.minimum(L / (1024 * M), 4096)
    w = r**P
    s4, s5, s8 = (np.maximum(smooth(v, SIGMA), 0) for v in (w, w * r, w * w))
    F = 1024 * M * s5 / np.maximum(s4, 1e-300)
    if kind.startswith("area"):
        a = s4 * s4 / np.maximum(s8, 1e-300)
        F = F * np.minimum(1, a / value) ** (2 if kind == "area2" else 1)
    return F


def shown(L, F, M, top=0.0):
    A = np.maximum(M, F / Q)
    return np.maximum(np.minimum(L * key(M) / M, np.maximum(C * key(M), top * key(A))), L * key(A) / A)


def stray(theta2):
    i = 1 / np.sqrt(theta2 + 0.01)
    return ((10 * i + 5.128) * i + 0.0513) * i + 0.00125


def grid(n):
    y, x = np.mgrid[:n, :n] - (n - 1) / 2
    return x, y


def star(n, lux, scale, dx=0.0, dy=0.0):
    """Moffat of FWHM 1.6 px over sub-samples of a pixel. scale: degrees of sky along a pixel."""
    x, y = grid(n)
    a2 = (1.6 * 0.98073) ** 2
    o = (np.arange(5) - 2) / 5
    p = sum(2 / (np.pi * a2 * (1 + ((x - dx + i) ** 2 + (y - dy + j) ** 2) / a2) ** 3) for i in o for j in o) / 25
    return lux * p / np.radians(scale) ** 2


def lux(mag):
    return 2.54e-6 * 10 ** (-0.4 * mag)


def moon(n, radius, lit, k=None, sea=True):
    """A disc in pixels: full with seas, or a crescent of the lit fraction k shaded by Lommel-Seeliger. Light, lit part."""
    x, y = (v / radius for v in grid(n))
    o = (np.arange(4) - 1.5) / 4 / radius
    light = np.zeros((n, n))
    for i in o:
        for j in o:
            X, Y = x + i, y + j
            z2 = 1 - X * X - Y * Y
            z = np.sqrt(np.maximum(z2, 0))
            if k is None:
                s = np.where(z2 > 0, np.where((X + 0.35) ** 2 + (Y - 0.2) ** 2 < 0.2, 0.55, 1.0) if sea else 1.0, 0)
            else:
                cosine = 2 * k - 1  # of the phase angle
                mu0 = X * np.sqrt(1 - cosine**2) + z * cosine
                s = np.where((z2 > 0) & (mu0 > 0), mu0 / np.maximum(mu0 + z, 1e-6), 0)
            light += s / 16
    # The same mean as today's exposure uses: light over the lit part of the disc.
    light *= lit * np.pi * radius**2 * (1 if k is None else k) / light.sum()
    return light


def veil(light, scale):
    """CIE 146 of the drawn light, `scale` degrees of sky along a pixel."""
    n = len(light)
    d = np.fft.fftfreq(2 * n, 1 / (2 * n)) * scale
    kernel = stray(d[:, None] ** 2 + d[None] ** 2)
    out = np.fft.irfft2(np.fft.rfft2(light, (2 * n, 2 * n)) * np.fft.rfft2(kernel), (2 * n, 2 * n))[:n, :n]
    return np.maximum(out, 0) * np.radians(scale) ** 2


RULES = {"pixel": ("pixel", 0), "blur 0.05": ("blur", 0.05), "blur 0.10": ("blur", 0.10), "area 6'": ("area", np.pi * (0.05 / PX) ** 2),
         "area 4'": ("area", np.pi * (0.0333 / PX) ** 2), "area^2 6'": ("area2", np.pi * (0.05 / PX) ** 2)}

if __name__ == "__main__":
    out = {}
    print("== discs: mean code of the lit part, today | by rule. 12.2 px is the naked eye's Moon")
    for name, radius, lit, M, k in (("full, naked eye", 12.2, 3000, 0.03, None), ("full, x6", 73, 3000, 0.03, None), ("crescent 0.30", 12.2, 700, 0.5, 0.30),
                                    ("crescent 0.15", 12.2, 400, 0.5, 0.15), ("crescent 0.08", 12.2, 250, 0.5, 0.08), ("crescent 0.04", 12.2, 150, 0.5, 0.04),
                                    ("crescent 0.15, x6", 73, 400, 0.5, 0.15)):
        n = 512
        light = moon(n, radius, lit, k)
        L = light + M + veil(light, 0.26 / radius)
        old = M * key(M) / M + (L - M) * min(key(M) / M, 5e-4 * (3000 / max(lit, 50)) ** 0.75)
        on = light > 0.1 * lit
        row = {"today": float(code(old)[on].mean())}
        for r, rule in RULES.items():
            F = around(L, M, rule)
            row[r] = float(code(shown(L, F, M))[on].mean())
            row[r + ", F/lit"] = float(np.median(F[on]) / lit)
        out[name] = row
        print(f"{name:22s} {row['today']:6.1f} |", "  ".join(f"{r} {row[r]:.1f} ({row[r + ', F/lit']:.2f})" for r in RULES))
    print("== stars, 0.1 degree a pixel: code of the peak pixel and displayed light over the sky (today = 1)")
    for M, label in ((3e-4, "moonless"), (0.03, "moonlit")):
        for scale in (0.1, 0.0111):
            for mag in (-4.4, -1.5, 0, 2, 3, 4, 6):
                L = star(257, lux(mag), scale) + M
                old = shown(L, 0 * L, M)
                light = lambda y: (y * (1 + y / 144) / (1 + y)).clip(0, 1)
                base = (light(old) - light(np.array(key(M)))).sum()
                row = {"today": float(code(old).max())}
                for r, rule in RULES.items():
                    y = shown(L, around(L, M, rule), M)
                    row[r] = [float(code(y).max()), float((light(y) - light(np.array(key(M)))).sum() / base)]
                out[f"star {mag} {label} {scale}"] = row
                print(f"{label} {scale:6.4f} mag {mag:5.1f} {row['today']:5.0f} |", "  ".join(f"{r} {row[r][0]:.0f}/{row[r][1]:.2f}" for r in RULES))
    Path(__file__).with_name("audit.json").write_text(json.dumps(out, indent=1), newline="\n")
