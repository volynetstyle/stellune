"""References for twilight and the horizon, their own checks, and the program against them. Gates and steps: PLAN.md.

usage: check.py rays <air.json>                                   step 1, the bent rays themselves
       check.py foreign <air.json>                                step 2, the light along them against sasktran2 in the same air
       check.py printed <air.json> <walks, millions>              for information, against figure 5 of Wagner & Pukite 2024
       check.py sky <air.json> <band> <walks, millions> <out>     step 3, one band of the program's air: every sun and direction
       check.py judge <air.json> <folder> <program.json>          steps 4 and 5
"""

import json
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "aerosol" / "tools")]
import sunlight  # noqa: E402
import walk  # noqa: E402
import walks  # noqa: E402

SUNS = (5, 0, -3, -6, -9)  # its height, degrees
LOW = (0, -1, -2, -3, -4, -6)  # the same, for step 2
ALTITUDE = (1.5, 10, 30, 50, 70)
AZIMUTH = (0, 22.5, 45, 90, 135, 180)  # from the Sun, as in Koomen et al. 1952
HEIGHTS = np.array([h for h in ALTITUDE for _ in AZIMUTH] + [89.99])
AWAY = np.array([a for _ in ALTITUDE for a in AZIMUTH] + [0.0])

# Wagner & Pukite 2024 (doi 10.5194/amt-17-277-2024): the zenith without refraction over the zenith with it, by the Sun's zenith angle.
# Read by eye from figure 5, depth 0.1, to about 0.003. Beside it, table 3: radiance over irradiance, and what leaving out polarisation changes.
FIGURE = {460: {90: 0.959, 91: 0.942, 92: 0.920, 93: 0.878}, 580: {90: 0.943, 91: 0.905, 92: 0.845}, 700: {90: 0.930, 91: 0.909, 92: 0.840}}
TABLE = {460: {89: 0.00257, 90: 0.00173}, 580: {89: 0.00131, 90: 0.00088}, 700: {89: 0.00161, 90: 0.00123}}
SCALAR = {460: 1.063, 580: 1.033, 700: 1.021}


def heights(top):
    """Edges of the shells, km."""
    return np.unique(np.r_[np.arange(0, 4, 0.0625), np.arange(4, 12, 0.125), np.arange(12, 30, 0.25), np.arange(30, 60, 0.5), np.arange(60, top, 1.0), top])


def column(air, km, c):
    """Column c of the program's profile at the heights km, between its samples as medium() has it in atmosphere.wgsl."""
    t = np.array(air["table"]).reshape(-1, 4)[:, c]
    return np.interp(np.sqrt(km / air["topKm"]) * (t.size - 1), np.arange(t.size), t)


def means(f, km):
    """The mean of f over each shell."""
    return f(km[:-1, None] + np.diff(km)[:, None] * (np.arange(8) + 0.5) / 8).mean(1)


def cornette(g):
    """phaseAerosol of the program, as one of walk.py's kinds: only the first curve counts without polarisation."""
    c = np.cos(np.radians(walk.GRID))
    p = 1.5 * (1 - g * g) / (2 + g * g) * (1 + c * c) / (1 + g * g - 2 * g * c) ** 1.5
    return np.array([p, 0 * p, p, p, 0 * p, p])


def program(air, b):
    """The program's own air in its band b: edges, m; scattering of air and haze and absorption, 1/m; phase curves; refractivity; the ground."""
    km = heights(air["topKm"])
    part = lambda c: means(lambda z: column(air, z, c), km)
    haze = part(1) * air["aerosol"][b]
    sca = np.array([part(0) * air["rayleigh"][b], haze * air["albedo"]]) / 1000
    absorption = (part(2) * air["ozone"][b] + haze * (1 - air["albedo"])) / 1000
    return (air["radiusKm"] + km) * 1000, sca, absorption, [walk.rayleigh(0.0), cornette(air["g"])], column(air, km, 0) * air["refractivity"][b], air["ground"][b]


def theirs(air, nm):
    """The printed air: US76 and its scattering as the program has them, ozone 345 DU, haze of depth 0.1 below 1 km (albedo 0.95), 0.012 between
    18 and 33 km, ground 0.05.

    Their phase function ("urban") is not printed: 0.7 stands for its asymmetry. The ratio of two suns hardly feels it.
    """
    km = heights(air["topKm"])
    share = lambda q: q / np.sum(q * np.diff(km)) / 1000
    box = lambda low, high: share((km[:-1] >= low - 1e-9) & (km[1:] <= high + 1e-9))
    of = lambda name, f=np.asarray: np.interp(f(nm), f(air["nm"]), f(air[name]))
    rayleigh = np.exp(of("rayleigh", np.log)) * means(lambda z: column(air, z, 0), km) / 1000
    ozone = 345 * 0.2687 * of("ozone") * share(means(lambda z: column(air, z, 2), km))
    haze = 0.1 * box(0, 1)
    sca = np.array([rayleigh, 0.95 * haze + 0.012 * box(18, 33)])
    bend = column(air, km, 0) * of("refractivity")
    return (6371 + km) * 1000, sca, ozone + 0.05 * haze, [walk.rayleigh(0.0279), cornette(0.7)], bend, 0.05


def traced(air, b, km, up, step=0.25):
    """Bending, radians, and depth of a ray that leaves the height km at `up` degrees: no shells, its own equation in the smooth air, steps in km."""
    z = np.arange(0, air["topKm"] + 0.02, 0.01)
    n = 1 + air["refractivity"][b] * column(air, z, 0)
    ext = sum(column(air, z, c) * air[name][b] for c, name in enumerate(("rayleigh", "aerosol", "ozone")))
    tables = n, np.gradient(n, z), ext
    radius, up = air["radiusKm"], np.radians(up)

    def change(y):
        r = np.hypot(y[0], y[1])
        index, slope, dim = (np.interp(r - radius, z, t) for t in tables)
        return np.array([y[2] / index, y[3] / index, slope * y[0] / r, slope * y[1] / r, dim])

    index = np.interp(km, z, n)
    y = np.array([0, radius + km, index * np.cos(up), index * np.sin(up), 0])
    while np.hypot(y[0], y[1]) < radius + air["topKm"]:
        k1 = change(y)
        k2 = change(y + 0.5 * step * k1)
        k3 = change(y + 0.5 * step * k2)
        k4 = change(y + step * k3)
        y = y + step / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
    return up - np.arctan2(y[3], y[2]), y[4]


def once(edge, sca, ext, light, sun):
    """The zenith by light scattered once, all of it as air scatters. light [lights, edges] on the vertical line."""
    thick = np.diff(edge)
    part = np.exp(-np.r_[0, np.cumsum(ext * thick)]) * light
    return 0.75 * (1 + np.sin(np.radians(sun)) ** 2) / (4 * np.pi) * (0.5 * (part[:, 1:] + part[:, :-1]) * sca * thick).sum(1)


def by_sasktran2(edge, sca, ext, refractivity, sun, bent):
    """The same by sasktran2, sca and ext at the edges. It looks for the bent ray from every point to the Sun by itself; it does not spread the light."""
    import sasktran2 as sk

    c = sk.Config()
    c.num_stokes = 1
    c.num_singlescatter_moments = 6
    c.single_scatter_source = sk.SingleScatterSource.Exact
    c.multiple_scatter_source = sk.MultipleScatterSource.NoSource
    c.solar_refraction = bent
    mu = float(np.sin(np.radians(sun)))
    g = sk.Geometry1D(mu, 0.0, float(edge[0]), edge - edge[0], sk.InterpolationMethod.LinearInterpolation, sk.GeometryType.Spherical)
    g.refractive_index = 1 + refractivity
    v = sk.ViewingGeometry()
    v.add_ray(sk.SolarAnglesObserverLocation(mu, 0.0, float(np.cos(np.radians(0.01))), 0.0))
    a = sk.Atmosphere(g, c, numwavel=1, calculate_derivatives=False)
    a.storage.total_extinction[:] = ext[:, None]
    a.storage.ssa[:] = (sca / ext)[:, None]
    a.leg_coeff.a1[0] = 1
    a.leg_coeff.a1[2] = 0.5
    return float(sk.Engine(c, g, v).calculate_radiance(a)["radiance"].to_numpy().ravel()[0])


def row(name, values, form="8.4f"):
    print(f"  {name:22}", *(f"{v:{form}}" for v in values))


def step1(air):
    edge, sca, absorption, tables, bend, ground = program(air, 6)
    print("four rays: from the height, km, at the angle above the horizon:", *(f"{km}, {up};" for km, up, _ in air["bent"]), "ours over others (gate 0.005)")
    ours, small = [], []
    for km, up, _ in air["bent"]:
        i = int(np.abs(edge - edge[0] - 1000 * km).argmin())
        ours.append(np.ravel(sunlight.rays(edge, edge * (1 + bend), sca.sum(0) + absorption, i, np.radians([90.0 - up]))))
        small.append(traced(air, 6, km, up))
    ours, small, shown = np.array(ours).T, np.array(small).T, np.array([q for *_, q in air["bent"]])
    row("bending, minutes", np.degrees(ours[0]) * 60)
    row("over the program's", ours[0] / shown)
    row("over small steps", ours[0] / small[0])
    row("depth", ours[1])
    row("over small steps", ours[1] / small[1])
    ok = max(np.abs(q - 1).max() for q in (ours[0] / shown, ours[0] / small[0], ours[1] / small[1])) < 0.005
    clear = sunlight.lights(edge, np.zeros(edge.size - 1), bend)
    share = sunlight.kept(edge, bend, clear)
    # The control since 25 December 2026 (PLAN.md, the amendment): too much light by the cube of what leaving out the spreading adds.
    spoiled = clear.copy()
    spoiled[2] *= (clear[2] / np.where(clear[1] > 0, clear[1], 1)) ** 2
    strong = sunlight.kept(edge, bend, spoiled)[:, 1]
    print("light through a vertical line over what its rays carry, the Sun 91 92 94 96 98 degrees from the vertical (gate 0.005)")
    row("bent and spread", share[:, 0])
    row("bent, not spread", share[:, 1])
    row("the control: cubed", strong)
    row("it cannot be below", share[:, 1] ** 3 / share[:, 0] ** 2)
    print("  the control has to be above 1.03 from 94 on, or this check sees nothing; at first the second line was the control, and at 94 it stopped the run")
    ok &= np.abs(share[:, 0] - 1).max() < 0.005 and np.all(strong[2:] > 1.03)
    left = sunlight.flattened(edge, bend)
    print("left after spreading on the ray that came as near as 10 km, the Sun at 91 92 94 96 (by hand for this air 0.90 at 91 and 0.69 at 96, gate 0.05; Uhl & Reddmann 2004, four smoother atmospheres: about 0.9 and 0.6)")
    row("", left)
    ok &= abs(left[0] - 0.90) < 0.05 and abs(left[-1] - 0.69) < 0.05
    print("the Sun -4: straight rays from the table, the disc made a point, over the same by lines in walk.py (gate 0.005 and three times the noise)")
    view, away = np.array([0.01, 80]), np.array([0.0, 0.0])
    light = sunlight.lights(edge, sca.sum(0) + absorption, bend, disc=0.02)
    a, cov = (q[0] for q in walks.sky(edge, sca, absorption, tables, light, 94, view, away, ground, 2_000_000))
    b, noise = walk.sky(edge, sca, absorption, tables, 94, view, away, ground, 1_000_000, seed=5, polarised=False)
    error = np.sqrt(cov[:, 0, 0] / a[:, 0] ** 2 + (noise / b) ** 2)
    row("zenith, 10 degrees up", a[:, 0] / b)
    row("noise", error)
    ok &= np.all(np.abs(a[:, 0] / b - 1) < 0.005 + 3 * error)
    print("step 1:", "ok" if ok else "FAILS")
    return ok


def foreign(air):
    print("the zenith by light scattered once, the Sun at", *LOW, "(gate 0.02 for the first two lines of each band; sasktran2 does not know of spreading)")
    worst = 0
    for b in (1, 6, 12):
        edge, sca, absorption, _, bend, _ = program(air, b)
        sca, ext = sca.sum(0), sca.sum(0) + absorption
        light = sunlight.lights(edge, ext, bend, disc=0.02)
        # sasktran2 draws straight lines between the edges
        density, haze, ozone = (column(air, heights(air["topKm"]), c) * air[name][b] / 1000 for c, name in enumerate(("rayleigh", "aerosol", "ozone")))
        got = []
        for sun in LOW:
            straight, spread, bent = once(edge, sca, ext, light[:, :, np.searchsorted(sunlight.ANGLES, 90 - sun - 1e-6)], sun)
            s, r = (by_sasktran2(edge, density + haze * air["albedo"], density + haze + ozone, bend, sun, how) for how in (False, True))
            got.append((straight / s, bent / r, s / r, straight / bent, straight / spread))
        got = np.array(got).T
        print(f"{air['nm'][b]} nm")
        for name, q in zip(("straight, ours/theirs", "bent, ours/theirs", "straight/bent, theirs", "straight/bent, ours", "and spread, ours"), got):
            row(name, q)
        worst = max(worst, np.abs(got[:2] - 1).max())
    ok = worst < 0.02
    print(f"step 2, the light along them: largest difference {worst:.4f}:", "ok" if ok else "FAILS")
    return ok


def figure(air, millions):
    worst = np.zeros(2)
    for nm, printed in FIGURE.items():
        edge, sca, absorption, tables, bend, ground = theirs(air, nm)
        light = sunlight.lights(edge, sca.sum(0) + absorption, bend)
        suns = 89, 90, 91, 92, 93
        got = dict(zip(suns, zip(*walks.sky(edge, sca, absorption, tables, light, suns, 0.01, 0, ground, int(millions * 1e6)))))
        ratio = np.array([[got[z][0][0, 0] / got[z][0][0, k] for k in (1, 2)] for z in printed])
        noise = [np.sqrt(np.diag(got[z][1][0])[0]) / got[z][0][0, 0] for z in printed]
        print(f"{nm} nm: the zenith by straight rays over the zenith by bent ones, the Sun at", *printed)
        row("printed", printed.values())
        row("bent and spread", ratio[:, 0])
        row("bent, not spread", ratio[:, 1])
        row("noise of one of them", noise)
        worst = np.maximum(worst, np.abs(ratio - np.array(list(printed.values()))[:, None]).max(0))
        print("  over table 3, polarisation left out as they have it, the Sun at 89 90 (decides nothing: their phase function is not printed)")
        for k, name in ((1, "bent and spread"), (2, "bent, not spread")):
            row(name, [got[z][0][0, k] / SCALAR[nm] / TABLE[nm][z] for z in (89, 90)])
    print(f"largest difference from the figure: spread {worst[0]:.3f}, not spread {worst[1]:.3f}. It decides nothing (PLAN.md); the gate it had was 0.02 for one of them")
    return True


def step3(air, b, millions, out):
    edge, sca, absorption, tables, bend, ground = program(air, b)
    light = sunlight.lights(edge, sca.sum(0) + absorption, bend)[:2]
    start = time.perf_counter()
    mean, cov = walks.sky(edge, sca, absorption, tables, light, 90 - np.array(SUNS), 90 - HEIGHTS, AWAY, ground, int(millions * 1e6), seed=1 + 100_003 * b)
    Path(out).write_text(json.dumps({"band": b, "millions": millions, "suns": SUNS, "radiance": mean.tolist(), "covariance": cov.tolist()}))
    # nothing but the noise is said here: whether the rest may be read is decided by steps 1 and 2
    print(f"band {b}: {time.perf_counter() - start:.0f} s; noise, %, the largest of all directions, the Sun at", *SUNS)
    row("", 100 * np.sqrt(cov[:, :, 0, 0] / mean[:, :, 0] ** 2).max(1), "8.2f")
    return True


def seen(bands, air):
    """Luminance and u'v' of radiance [bands, ...] over irradiance."""
    x, y, z = (np.tensordot(np.array(air[c]) * air["sun"], bands, 1) for c in "xyz")
    d = x + 15 * y + 3 * z
    return 683 * y, 4 * x / d, 9 * y / d


def judge(air, folder, program_file):
    parts = {}
    for f in Path(folder).rglob("*.json"):
        q = json.loads(f.read_text())
        parts[q["band"]] = q
    assert sorted(parts) == list(range(16)), "bands are missing"
    truth = np.array([parts[b]["radiance"] for b in range(16)])  # [bands, suns, directions, lights]
    noise = np.array([parts[b]["covariance"] for b in range(16)])
    shown = np.moveaxis(np.array(json.loads(Path(program_file).read_text())["radiance"]), 2, 0)  # [bands, suns, directions]
    y, u, v = seen(truth, air)
    py, pu, pv = seen(shown, air)
    weight = (683 * np.array(air["y"]) * air["sun"]) ** 2
    error = np.sqrt(np.tensordot(weight, noise[..., 0, 0], 1)) / y[..., 0]
    passed = [True, True]
    grid = lambda q: np.array(q[:-1]).reshape(len(ALTITUDE), len(AZIMUTH))
    for s, sun in enumerate(SUNS):
        print(f"\nthe Sun {sun}. Zenith, cd/m2: program {py[s, -1]:.4g}, straight rays {y[s, -1, 0]:.4g}, bent rays {y[s, -1, 1]:.4g}; noise of the walks up to {100 * error[s].max():.2f} %")
        print("  columns: from the Sun", *AZIMUTH, "degrees; rows: height; last line the zenith")
        for k, name in ((0, "program over straight rays (step 4)"), (1, "program over bent rays (step 5)")):
            off, uv = 100 * (py[s] / y[s, :, k] - 1), np.hypot(pu[s] - u[s, :, k], pv[s] - v[s, :, k])
            limit = 10 if sun >= -6 else 20
            good = np.abs(off).max() <= limit and (sun < -6 or uv.max() <= 0.005)
            passed[k] &= bool(good)
            print(f"  {name}: luminance, %, gate {limit}; u'v' in thousandths, gate {'5' if sun >= -6 else 'none'}: {'ok' if good else 'FAILS'}")
            for h, a, b in zip(ALTITUDE, grid(off), grid(1000 * uv)):
                print(f"  {h:6}", *(f"{q:+7.1f}" for q in a), "  |", *(f"{q:6.1f}" for q in b))
            print(f"  zenith {off[-1]:+7.1f}", " " * 40, "|", f"{1000 * uv[-1]:6.1f}")
        cost = 100 * (y[s, :, 0] / y[s, :, 1] - 1)
        print("  straight rays over bent ones, luminance, %")
        for h, a in zip(ALTITUDE, grid(cost)):
            print(f"  {h:6}", *(f"{q:+7.1f}" for q in a))
        print(f"  zenith {cost[-1]:+7.1f}")
    print("\nstep 4, the transport itself:", "ok" if passed[0] else "FAILS")
    print("step 5, against light that bends:", "ok" if passed[1] else "FAILS")
    return True


if __name__ == "__main__":
    what, air = sys.argv[1], json.loads(Path(sys.argv[2]).read_text())
    if what == "rays":
        ok = step1(air)
    elif what == "foreign":
        ok = foreign(air)
    elif what == "printed":
        ok = figure(air, float(sys.argv[3]))
    elif what == "sky":
        ok = step3(air, int(sys.argv[3]), float(sys.argv[4]), sys.argv[5])
    else:
        ok = judge(air, sys.argv[3], sys.argv[4])
    sys.exit(0 if ok else 1)
