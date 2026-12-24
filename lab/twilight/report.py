"""Where steps 4 and 5 fail and by how much, from the numbers that are stored: PLAN.md, Borders. It decides nothing.

usage: report.py <air.json> <folder of the bands> <program.json>
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import ALTITUDE, AZIMUTH, SUNS, seen

NAMES = [f"{h:g} up, {a:g} from the Sun" for h in ALTITUDE for a in AZIMUTH] + ["zenith"]


def noise(mean, cov, air):
    """One standard error of u' and v' together, of the light 0: the bands are independent."""
    out = 0.0
    _, u, v = seen(mean, air)
    for b in range(len(mean)):
        moved = mean.copy()
        moved[b] += np.sqrt(cov[b])
        _, p, q = seen(moved, air)
        out = out + (p - u) ** 2 + (q - v) ** 2
    return np.sqrt(out)


def grid(q):
    for h, a in zip(ALTITUDE, np.array(q[:-1]).reshape(len(ALTITUDE), len(AZIMUTH))):
        print(f"  {h:6}", *(f"{v:+7.1f}" for v in a))
    print(f"  zenith {q[-1]:+7.1f}")


def main(air, folder, program):
    parts = {q["band"]: q for q in (json.loads(f.read_text()) for f in Path(folder).rglob("*.json"))}
    truth, cov = (np.array([parts[b][k] for b in range(16)]) for k in ("radiance", "covariance"))  # [band, sun, direction, light(, light)]
    shown = np.moveaxis(np.array(json.loads(Path(program).read_text())["radiance"]), 2, 0)
    straight, bent = truth[..., 0], truth[..., 1]
    spread = np.sqrt(cov[..., 0, 0]) / straight
    cost = np.sqrt(np.maximum(cov[..., 0, 0] / straight**2 + cov[..., 1, 1] / bent**2 - 2 * cov[..., 0, 1] / (straight * bent), 0))
    _, u, v = seen(straight, air)
    _, ub, vb = seen(bent, air)
    _, up, vp = seen(shown, air)
    error = noise(straight, cov[..., 0, 0], air)
    for s, sun in enumerate(SUNS):
        off = np.hypot(up[s] - u[s], vp[s] - v[s])
        at = int(off.argmax())
        beyond = off > 0.005
        print(f"\nthe Sun {sun}. Colour, program against straight rays, u'v' in thousandths: at most {1000 * off[at]:.1f} ({NAMES[at]}), the middle one {1000 * np.median(off):.1f}; beyond 5: {beyond.sum()} of {off.size} directions, by more than three standard errors: {(off - 3 * error[s] > 0.005).sum()}; standard error of the walks: at most {1000 * error[s].max():.1f}, there {1000 * error[s][at]:.1f}, in the zenith {1000 * error[s][-1]:.1f}")
        print(f"  the way it goes there: u' {1000 * (up[s][at] - u[s][at]):+.1f}, v' {1000 * (vp[s][at] - v[s][at]):+.1f}; in the zenith {1000 * (up[s][-1] - u[s][-1]):+.1f}, {1000 * (vp[s][-1] - v[s][-1]):+.1f}")
        print("  what straight rays cost in colour, by the reference alone: u' in thousandths, straight less bent")
        grid(1000 * (u[s] - ub[s]))
        print("  the same, v'")
        grid(1000 * (v[s] - vb[s]))
        print("  by band, %: nm; zenith: program over straight, its error, straight over bent, its error; the worst direction for colour: the same")
        for b, nm in enumerate(air["nm"]):
            line = [f"  {nm:6.1f}"]
            for d in (straight.shape[2] - 1, at):
                line += [f"{100 * (shown[b, s, d] / straight[b, s, d] - 1):+7.1f} +-{100 * spread[b, s, d]:4.1f} {100 * (straight[b, s, d] / bent[b, s, d] - 1):+7.1f} +-{100 * cost[b, s, d]:4.1f}"]
            print("   |".join(line))
    print("\nall directions together, program over straight rays, %, the mean over them and in brackets their spread, by band; the Sun at", *SUNS)
    for b, nm in enumerate(air["nm"]):
        q = 100 * (shown[b] / straight[b] - 1)
        print(f"  {nm:6.1f}", *(f"{m:+7.1f} ({w:4.1f})" for m, w in zip(q.mean(1), q.std(1))))


if __name__ == "__main__":
    main(json.loads(Path(sys.argv[1]).read_text()), sys.argv[2], sys.argv[3])
