"""F of section 7.2 beside its control: half the distance of two skies whose three depths are the same.

usage: floors.py <file or folder of floor.py> [the same of "floor.py repeat"]
For every ring and Sun: over all pairs, directions and the 13 bands of 392 to 692 nm, the median, the 95th percentile and the
share above 5 %; below, the colour against 0.004. Then the same with one number a pair, its mean over the ring and the bands.
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
import train


def read(path):
    p = Path(path)
    return [q for f in ([p] if p.is_file() else sorted(p.rglob("*.json"))) for q in json.loads(f.read_text())]


def show(got):
    print(" " * 16 + "".join(f"{lo:g}-{min(hi, 180):g}".rjust(22) for lo, hi in train.RINGS))
    for n in range(4):
        rows = ["", "", ""]
        for lo, hi in train.RINGS:
            e, u, whole = [], [], []
            for q in got:
                s = q["skies"][n]
                g = np.array(s["angle"])
                m = (g >= lo) & (g < hi)
                if m.any():
                    l = np.abs(np.array(s["light"])[:13][:, m])
                    e.append(l.ravel())
                    u.append(np.array(s["colour"])[m])
                    whole.append(np.abs(np.array(s["light"])[:13][:, m].mean()))
            if e:
                e, u, whole = np.concatenate(e), np.concatenate(u), np.array(whole)
                rows[0] += f"{100 * np.median(e):5.1f} {100 * np.percentile(e, 95):5.1f} {100 * np.mean(e > 0.05):3.0f} %".rjust(22)
                rows[1] += f"{np.median(u):.4f} {np.percentile(u, 95):.4f} {100 * np.mean(u > 0.004):3.0f} %".rjust(22)
                rows[2] += f"{100 * np.median(whole):5.1f} {100 * np.percentile(whole, 95):5.1f} {100 * np.mean(whole > 0.05):3.0f} %".rjust(22)
            else:
                rows = [r + "-".rjust(22) for r in rows]
        print(f"Sun {got[0]['skies'][n]['sun']:3}  light, %{rows[0]}\n         colour  {rows[1]}\n         ring, % {rows[2]}")


if __name__ == "__main__":
    for path, name in zip(sys.argv[1:], ("F: two stations", "control: one station within the hour")):
        got = read(path)
        air = lambda q, k: aeronet.AIR[q[k][0]]
        print(f"\n{name}: {len(got)} pairs, {sum(air(q, 'first') != air(q, 'second') for q in got)} of different airs; depth at 440 nm {np.percentile([q['tau'][0] for q in got], [5, 50, 95]).round(2)}")
        show(got)
