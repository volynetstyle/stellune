"""The Sun's disc near zero phase, whole and partly covered by the Earth (SUN.md). Writes out/sun_disc.json.
Run:  lab/.venv/Scripts/python -I lab/moon-opposition/sun_disc.py
"""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from extended import DISTANCES, GATE, R_SUN, disc_grid, k, limb, theta_E  # noqa: E402

AZ = np.radians(np.arange(32) * 11.25)
OBS = np.array([(0.0, 0.0)] + [(q * np.cos(a), q * np.sin(a)) for q in (0.25, 0.5, 0.75, 0.9, 1) for a in AZ])
# The problem is even in y: the observers above the axis stand for those below it.
OBS = OBS[OBS[:, 1] > -1e-12]


def run(n, step, stride=1):
    """Rows (D, Sun's offset, o, α, f, whole, K_ext, k). A whole Sun depends on α alone: read from a fine table."""
    x, y = disc_grid(n)
    w = limb(np.sqrt(np.maximum(0, 1 - x * x - y * y)))
    x, y, whole = x * R_SUN, y * R_SUN, w.sum()
    rows = []
    alphas = np.arange(0.2, 3.6, 0.005)
    table = np.array([w @ k(np.hypot(a + x, y)) / whole for a in alphas])
    for d in DISTANCES:
        tE = theta_E(d)
        for off in np.arange(0, tE + R_SUN + 1, step)[::stride]:
            seen = np.hypot(off + x, y) > tE
            if not seen.any():
                continue
            X, Y, V = off + x[seen], y[seen], w[seen]
            f = V.sum() / whole
            full = off >= tE + R_SUN
            for o in OBS * tE:
                a = np.hypot(off - o[0], o[1])
                kext = np.interp(a, alphas, table) if full else V @ k(np.hypot(X - o[0], Y - o[1])) / V.sum()
                rows.append((d, off, o[0] / tE, o[1] / tE, a, 1.0 if full else f, full, kext, float(k(a))))
    return np.array(rows, float)


def main():
    r = run(401, 0.01)
    a, b = run(401, 0.01, 8), run(801, 0.01, 8)
    index = {tuple(q[:4].round(6)): q for q in b}
    pairs = [(q, index[tuple(q[:4].round(6))]) for q in a if tuple(q[:4].round(6)) in index]
    conv = max(abs(np.log(p[7] / q[7])) for p, q in pairs if q[5] > 1e-3)
    print(f"halving the step moves K by at most {conv:.1e} over {len(pairs)} states (f > 0.001)")
    e, f, full = np.abs(np.log(r[:, 7] / r[:, 8])), r[:, 5], r[:, 6] == 1
    share = f * np.abs(r[:, 7] - r[:, 8]) / r[:, 8]
    at = lambda i: dict(d=r[i, 0], sun=round(r[i, 1], 3), o=r[i, 2:4].round(3).tolist(), alpha=round(r[i, 4], 3),  # noqa: E731
                        f=round(f[i], 3), K_ext=round(r[i, 7], 4), k=round(r[i, 8], 4))
    out = {"convergence": conv, "full": dict(max=float(e[full].max()), least_alpha=float(r[full, 4].min()),
                                             worst=at(np.flatnonzero(full)[e[full].argmax()]), passes=bool(e[full].max() <= GATE))}
    part = np.flatnonzero(~full)
    out["penumbra"] = dict(max=float(e[part].max()), worst=at(part[e[part].argmax()]), max_of_light=float(share[part].max()),
                           worst_of_light=at(part[share[part].argmax()]), by_f={})
    for lo, hi in ((0, 0.01), (0.01, 0.1), (0.1, 0.3), (0.3, 0.6), (0.6, 0.9), (0.9, 1.0)):
        q = part[(f[part] > lo) & (f[part] <= hi)]
        out["penumbra"]["by_f"][f"{lo}-{hi}"] = dict(max=float(e[q].max()), p50=float(np.median(e[q])), of_light=float(share[q].max()))
    print(json.dumps(out, indent=1))
    (HERE / "out" / "sun_disc.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    main()
