"""A trial of the tools in air that is made up: what the walks cost, whether they agree with the former ones (before.py), whether everything runs
to its end. Not a step of PLAN.md; of the program's sky it says nothing.

usage: probe.py make <air.json> <out>              another planet from the program's air
       probe.py speed <air> <walks, millions>      the walks against the former ones
       probe.py low <air> <seed>                   the same near the horizon in twilight, a million walks each, with other random numbers
       probe.py fake <band.json> <folder>          sixteen bands and a "program" with known errors, for check.py judge
"""

import json
import sys
import time
from pathlib import Path

import check  # first: it tells where the rest is
import before  # isort: skip
import numpy as np
import sunlight
import walks


def make(air, out):
    t = np.array(air["table"]).reshape(-1, 4)
    t[:, 0] **= 0.8
    air |= {"table": t.ravel().tolist(), "radiusKm": 4500, "albedo": 0.8, "g": 0.5, "ground": [0.4] * 16}
    air |= {name: (np.array(air[name]) * by).tolist() for name, by in (("rayleigh", 0.8), ("aerosol", 3), ("ozone", 3), ("refractivity", 1.5))}
    air["bent"] = [[km, up, check.traced(air, 6, km, up)[0]] for km, up, _ in air["bent"]]
    Path(out).write_text(json.dumps(air))


def speed(air, millions):
    edge, sca, absorption, tables, bend, ground = check.program(air, 6)
    start = time.perf_counter()
    light = sunlight.lights(edge, sca.sum(0) + absorption, bend)[:2]
    print(f"{edge.size - 1} shells, optical depth {np.sum((sca.sum(0) + absorption) * np.diff(edge)):.2f}; the tables of light: {time.perf_counter() - start:.0f} s")
    suns, view, away, count = (82, 92, 95), np.array([0.01, 60, 85]), np.array([0.0, 45, 135]), int(millions * 1e6)
    new = lambda n: walks.sky(edge, sca, absorption, tables, light, suns, view, away, ground, n, seed=1)
    old = lambda n: [np.array(q) for q in zip(*(before.sky(edge, sca, absorption, tables, light, z, view, away, ground, n, seed=900_001) for z in suns))]
    got, spent = [], []
    for name, f in (("now", new), ("before", old)):
        start = time.perf_counter()
        f(8)
        first = time.perf_counter() - start
        start = time.perf_counter()
        got.append(f(count))
        spent.append(time.perf_counter() - start)
        print(f"{name}: {spent[-1]:.0f} s for {len(suns)} suns, {len(view)} directions, {millions} million walks each; made ready in {first:.0f} s")
    print(f"{spent[1] / spent[0]:.1f} times faster")
    (a, da), (b, db) = got
    for s, z in enumerate(suns):
        print(f"the Sun {90 - z}")
        for k, name in enumerate(("straight", "bent")):
            one, two = (np.sqrt(q[s, :, k, k]) / p[s, :, k] for p, q in ((a, da), (b, db)))
            check.row(f"{name}, now/before", a[s, :, k] / b[s, :, k])
            check.row("  off, in its noise", (a[s, :, k] / b[s, :, k] - 1) / np.hypot(one, two), "8.1f")
            check.row("  noise, now/before", one / two, "8.2f")
        ratio = [p[s, :, 1] / p[s, :, 0] for p in (a, b)]
        check.row("bent/straight, now", ratio[0])
        check.row("bent/straight, before", ratio[1])


def low(air, seed):
    edge, sca, absorption, tables, bend, ground = check.program(air, 6)
    light = sunlight.lights(edge, sca.sum(0) + absorption, bend)[:2]
    suns, view, away = (92, 95), np.array([85, 88, 85, 89]), np.array([135.0, 180, 0, 90])
    a, da = walks.sky(edge, sca, absorption, tables, light, suns, view, away, ground, 1_000_000, seed=10_000_019 * seed)
    b, db = (np.array(q) for q in zip(*(before.sky(edge, sca, absorption, tables, light, z, view, away, ground, 1_000_000, seed=10_000_019 * seed + 5_000_011) for z in suns)))
    for s, z in enumerate(suns):
        one, two = (np.sqrt(q[s, :, 0, 0]) / p[s, :, 0] for p, q in ((a, da), (b, db)))
        print(f"LOW seed {seed} sun {90 - z}: now/before", *(f"{q:.5f}" for q in a[s, :, 0] / b[s, :, 0]), " noise of the ratio", *(f"{q:.5f}" for q in np.hypot(one, two)), " bent/straight now", *(f"{q:.5f}" for q in a[s, :, 1] / a[s, :, 0]), " before", *(f"{q:.5f}" for q in b[s, :, 1] / b[s, :, 0]))


def fake(band, folder):
    said = json.loads(Path(band).read_text())
    folder = Path(folder)
    (folder / "bands").mkdir(parents=True)
    for b in range(16):
        (folder / "bands" / f"{b}.json").write_text(json.dumps(said | {"band": b}))
    straight = np.array(said["radiance"])[:, :, 0] * np.array([1, 1.05, 0.85, 1, 1.15])[:, None]
    (folder / "program.json").write_text(json.dumps({"radiance": np.repeat(straight[:, :, None], 16, 2).tolist()}))
    print("the made-up program is off from straight rays by 0 +5 -15 0 +15 %: steps 4 and 5 have to fail at the Sun -3")


if __name__ == "__main__":
    what, file, *rest = sys.argv[1:]
    if what == "make":
        make(json.loads(Path(file).read_text()), rest[0])
    elif what == "speed":
        speed(json.loads(Path(file).read_text()), float(rest[0]))
    elif what == "low":
        low(json.loads(Path(file).read_text()), int(rest[0]))
    else:
        fake(file, rest[0])
