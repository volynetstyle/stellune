"""The opposition surge for extended sources (EXTENDED.md, d17064a): production's one-angle k against its average
over the Sun's disc, the Earth's disc (earthshine) and the eclipse's atmospheric ring.

Small-angle sky of a point on the Moon, in degrees, the Earth's centre at the origin; the observer at offset o inside
the Earth's disc. α of a direction ω is |ω - o|.
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/extended.py      (writes out/extended.json)
"""
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
B, H, ROLO_MIN = 4.118, 0.0598, 1.55
R_SUN = 0.2666  # deg at 1 AU
R_EARTH = 6371.0
DISTANCES = (356_000.0, 384_400.0, 407_000.0)
GATE = 0.01


def k(alpha):
    b = lambda a: 1 / (1 + np.tan(np.radians(a) / 2) / H)  # noqa: E731
    return np.where(alpha < ROLO_MIN, (1 + B * b(alpha)) / (1 + B * b(ROLO_MIN)), 1.0)


def limb(mu, lam=550.0, teff=5772.0):  # sources.ts limbDarkening
    kk = 14387768.8 / (lam * teff)
    x = lambda t: kk / (0.75 * (t + 2 / 3)) ** 0.25  # noqa: E731
    return np.expm1(x(1)) / np.expm1(x(np.maximum(0, mu)))


def disc_grid(n=161):
    u = (np.arange(n) + 0.5) / n * 2 - 1
    x, y = np.meshgrid(u, u)
    m = x * x + y * y < 1
    return x[m], y[m]


UX, UY = disc_grid()
theta_E = lambda d: np.degrees(np.arcsin(R_EARTH / d))  # noqa: E731


def observers(tE):
    f = (-1, -0.5, 0.5, 1)
    return [(0.0, 0.0)] + [(a * tE, 0.0) for a in f] + [(0.0, a * tE) for a in f]


def sun():
    rows = []
    mu = np.sqrt(np.maximum(0, 1 - UX**2 - UY**2))
    w = limb(mu)
    for ac in np.arange(0, 3.0001, 0.05):
        a = np.hypot(ac + UX * R_SUN, UY * R_SUN)
        kext = np.sum(k(a) * w) / np.sum(w)
        rows.append(dict(alpha=float(ac), K_ext=float(kext), K_prod=float(k(np.array(ac))),
                         err=float(abs(np.log(kext / k(np.array(ac)))))))
    return rows


def earth():
    rows = []
    for d in DISTANCES:
        tE = theta_E(d)
        nz = np.sqrt(np.maximum(0, 1 - UX**2 - UY**2))
        for phase in range(0, 181, 10):  # Sun-Earth-Moon angle
            p = np.radians(phase)
            s = np.array([np.sin(p), 0.0, np.cos(p)])  # the Sun as seen from the Earth; z toward the Moon
            w = np.maximum(0, UX * s[0] + nz * s[2])  # Lambert radiance ∝ cos(incidence)
            if w.sum() <= 0:
                continue
            cx, cy = np.sum(UX * tE * w) / w.sum(), 0.0
            for ox, oy in observers(tE):
                a = np.hypot(UX * tE - ox, UY * tE - oy)
                kext = np.sum(k(a) * w) / w.sum()
                kc = float(k(np.array(np.hypot(cx - ox, cy - oy))))
                rows.append(dict(d=d, phase=phase, obs=[ox / tE, oy / tE], K_ext=float(kext),
                                 err_vs_1=float(abs(np.log(kext))), err_vs_centroid=float(abs(np.log(kext / kc)))))
    return rows


def ring():
    rows = []
    az = np.radians(np.arange(0, 360, 0.5))
    for d in DISTANCES:
        tE = theta_E(d)
        rx, ry = tE * np.cos(az), tE * np.sin(az)
        for off in np.linspace(0, tE + R_SUN, 25):  # the Sun's centre seen from the lunar point
            for ox, oy in observers(tE):
                kext = float(np.mean(k(np.hypot(rx - ox, ry - oy))))
                kp = float(k(np.array(np.hypot(off - ox, -oy))))
                rows.append(dict(d=d, sun_offset=float(off), obs=[ox / tE, oy / tE], K_ext=kext, K_prod=kp,
                                 err=float(abs(np.log(kext / kp)))))
    return rows


def summary(rows, key):
    e = np.array([r[key] for r in rows])
    worst = rows[int(np.argmax(e))]
    return dict(max=float(e.max()), p50=float(np.median(e)), p95=float(np.percentile(e, 95)),
                passes=bool(e.max() <= GATE), worst=worst)


def main():
    s, e, r = sun(), earth(), ring()
    res = dict(sun=summary(s, "err"), earthshine_vs_k1=summary(e, "err_vs_1"),
               earthshine_vs_centroid=summary(e, "err_vs_centroid"), ring=summary(r, "err"))
    (HERE / "out" / "extended.json").write_text(json.dumps(dict(summary=res, sun=s), indent=1))
    for name, v in res.items():
        print(f"{name:24s} max {v['max']:.4f} p50 {v['p50']:.4f} p95 {v['p95']:.4f} passes {v['passes']}  worst "
              f"{ {k_: v['worst'][k_] for k_ in v['worst'] if k_ not in ('err', 'err_vs_1', 'err_vs_centroid')} }")


if __name__ == "__main__":
    main()
