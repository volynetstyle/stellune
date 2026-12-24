"""K3, stage 2: do AERONET's published numbers fit each other, and are units and radii read rightly? K3.md is the protocol.

usage: k3.py identities <folder of AERONET's files> <out>      part A, no optics
       k3.py spheres <folder> <out>                            part B, Mie
"""

import hashlib
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aeronet
from truth import BANDS, FINE, RADII

STEP = np.log(300) / 21
OUT = []


def load(folder, name):
    """All stations' rows of one kind: {column: numbers}, with the station and the moment."""
    names, body, key = None, [], []
    for site in aeronet.AIR:
        head, got = aeronet.rows(Path(folder) / site / f"{name}.txt")
        assert names in (None, head), site
        names = head
        body += [[f[i] for i in range(len(head))] for f in got]
        key += [(site, f[1], f[2]) for f in got]
    text = np.array(body)
    out = {"key": key}
    for i, n in enumerate(names):
        if i > 2:
            v = np.genfromtxt(text[:, i]) if n[0].isdigit() or text[0, i].replace("-", "").replace(".", "").isdigit() else None
            if v is not None:
                v[v <= -999] = np.nan
                out[n] = v
    return out


def step(v):
    """Half the step of the last digit that this column really has."""
    v = v[np.isfinite(v)]
    for d in range(7):
        if (np.abs(v * 10**d - np.round(v * 10**d)) < 1e-3).all():
            return 0.5 * 10.0**-d
    return 0.5e-6


def judge(what, off, may, scale, ball):
    """off: the difference of both sides; may: what rounding allows; scale: what the difference is taken over."""
    for who, use in (("spheres", ball), ("all", np.ones_like(ball))):
        good = use & np.isfinite(off) & np.isfinite(may)
        o, m, s = np.abs(off[good]), np.broadcast_to(may, off.shape)[good], np.abs(np.broadcast_to(scale, off.shape)[good])
        if not o.size:
            print(f"{what:62} {who:8} no rows")
            continue
        within, part = (o <= m * 1.001 + 1e-12).mean(), o / s
        q99 = np.quantile(part, 0.99)
        how = "exact" if within >= 0.99 else "close" if q99 <= 5e-3 else "FAILS"
        OUT.append(dict(what=what, who=who, rows=int(o.size), within=float(within), median=float(np.median(part)), q99=float(q99), most=float(part.max()), how=how))
        print(f"{what:62} {who:8}{o.size:7}  within the digits {100 * within:6.2f} %, median {np.median(part):.1e}, 99 % {q99:.1e}, most {part.max():.1e}  {how}", flush=True)


def identities(folder, out):
    a, p = load(folder, "inversion15"), load(folder, "phase15")
    ball = a["Sphericity_Factor(%)"] >= 99
    print(len(ball), "retrievals,", ball.sum(), "of spheres")
    radii = np.array([float(n) for n in a if n[0].isdigit()])
    off = np.abs(radii - 0.05 * 300 ** (np.arange(22) / 21)).max()
    print(f"A1 the 22 radii: off by at most {off:.1e} um, the printed step is 1e-06:", "exact" if off <= 1.0e-6 else "FAILS")
    assert np.allclose(radii, RADII)
    v = np.stack([a[f"{r:.6f}"] for r in radii], 1)
    lnr, hv = np.log(radii), step(v)
    print("half steps of the last digit: sizes", hv, " volume", step(a["VolC-T"]), " radius", step(a["REff-T"]), " extinction", step(a["AOD_Extinction-Total[440nm]"]), " albedo", step(a["Single_Scattering_Albedo[440nm]"]), " asymmetry", step(a["Asymmetry_Factor-Total[440nm]"]))

    def moments(w):
        """Volume, effective radius, median radius, width of the 22 values under these weights, and what rounding of the values may do."""
        u = v * w * STEP
        vol, inv = u.sum(1), (u / radii).sum(1)
        with np.errstate(all="ignore"):
            eff, mean = vol / inv, (u * lnr).sum(1) / vol
            var = (u * (lnr - mean[:, None]) ** 2).sum(1) / vol
            h = w * STEP * hv
            return (vol, eff, np.exp(mean), np.sqrt(var)), (
                h.sum(-1) * np.ones_like(vol),
                (h * np.abs(1 / inv[:, None] - vol[:, None] / inv[:, None] ** 2 / radii)).sum(1),
                np.exp(mean) * (h * np.abs(lnr - mean[:, None])).sum(1) / vol,
                (h * np.abs((lnr - mean[:, None]) ** 2 - var[:, None])).sum(1) / vol / 2 / np.sqrt(var),
            )

    ends = {"half": np.where(np.isin(np.arange(22), (0, 21)), 0.5, 1.0), "whole": np.ones(22)}
    cut = a["Inflection_Radius_of_Size_Distribution(um)"]
    at = np.abs(np.log(cut)[:, None] - lnr).argmin(1)
    print(f"the point of division is one of the 22 in {100 * (np.abs(radii[at] / cut - 1) < 2e-3).mean():.2f} % of the rows")
    names = dict(VolC="volume", REff="effective radius", VMR="median radius", Std="width")
    for part in "TFC":
        for rule, w in ends.items():
            shares = {"": 1.0} if part == "T" else {f", division {n}": f for n, f in (("half to each", 0.5), ("to the fine", 1.0 if part == "F" else 0.0), ("to the coarse", 0.0 if part == "F" else 1.0))}
            for name, f in shares.items():
                n = np.arange(22)
                side = 1.0 if part == "T" else np.where(n == at[:, None], f, (n < at[:, None]) if part == "F" else (n > at[:, None]))
                got, may = moments(w * side)
                for (col, word), g, m in zip(names.items(), got, may):
                    pub = a[f"{col}-{part}"]
                    judge(f"{'A2' if part == 'T' else 'A3'} {word}, {dict(T='total', F='fine', C='coarse')[part]}, ends {rule}{name}", g - pub, m + step(pub), pub, ball)
    judge("A4 volume, total = fine + coarse", a["VolC-F"] + a["VolC-C"] - a["VolC-T"], 3 * step(a["VolC-T"]), a["VolC-T"], ball)
    for b in BANDS:
        ext, ssa, ab = a[f"AOD_Extinction-Total[{b}nm]"], a[f"Single_Scattering_Albedo[{b}nm]"], a[f"Absorption_AOD[{b}nm]"]
        judge(f"A4 extinction {b}, total = fine + coarse", a[f"AOD_Extinction-Fine[{b}nm]"] + a[f"AOD_Extinction-Coarse[{b}nm]"] - ext, 3 * step(ext), ext, ball)
        judge(f"A5 absorption {b} = extinction (1 - albedo), over extinction", ext * (1 - ssa) - ab, step(ab) + (1 - ssa) * step(ext) + ext * step(ssa), ext, ball)

    # the phase functions: the same moments
    where = {k: i for i, k in enumerate(p["key"])}
    row = np.array([where.get(k, -1) for k in a["key"]])
    print(f"phase functions for {100 * (row >= 0).mean():.2f} % of the retrievals")
    angle = np.array([float(n.split("[")[0]) for n in p if n.endswith("[440nm]") and n[0].isdigit()])
    mu, w = np.polynomial.legendre.leggauss(80)
    node = np.degrees(np.arccos(mu))  # from 180 down, as in the file
    inner = ~np.isin(angle, (0.0, 90.0, 180.0))
    off = np.abs(angle[inner] - node).max() if inner.sum() == 80 else np.nan
    print(f"A6 {angle.size} angles; the 80 inner ones off Gauss's nodes by at most {off:.4f} deg, the printed step is 0.01:", "exact" if off <= 0.00501 else "FAILS")
    for b in BANDS:
        f = np.stack([p[f"{q:.6f}[{b}nm]"] for q in angle], 1)[row]
        f[row < 0] = np.nan
        hf, g = step(f), a[f"Asymmetry_Factor-Total[{b}nm]"]
        mean, tilt = f[:, inner] @ w / 2, f[:, inner] @ (w * mu) / 2
        if b == 440:
            print(f"half step of the phase function {hf}; the mean over the sphere, median {np.nanmedian(mean):.6f}")
        judge(f"A7 mean of the phase function {b} = 1", mean - 1, hf, 1, ball)
        judge(f"A8 asymmetry {b}, as it is", tilt - g, step(g) + hf / 2, g, ball)
        judge(f"A8 asymmetry {b}, over the mean", tilt / mean - g, step(g) + hf, g, ball)
        ssa, lidar = a[f"Single_Scattering_Albedo[{b}nm]"], a[f"Lidar_Ratio[{b}nm]"]
        back = f[:, angle == 180.0][:, 0]
        judge(f"A9 lidar ratio {b} = 4 pi / (albedo P(180))", 4 * np.pi / (ssa * back) - lidar, step(lidar) + 4 * np.pi / (ssa * back) * (step(ssa) / ssa + hf / back), lidar, ball)
    lnw = np.log(BANDS[:3])
    for col, pub in (("AOD_Extinction-Total", "Extinction_Angstrom_Exponent_440-870nm-Total"), ("Absorption_AOD", "Absorption_Angstrom_Exponent_440-870nm")):
        t = np.stack([a[f"{col}[{b}nm]"] for b in BANDS[:3]], 1)
        with np.errstate(all="ignore"):
            lnt, h = np.log(np.where(t > 0, t, np.nan)), step(t) / np.where(t > 0, t, np.nan)
        d = lnw - lnw.mean()
        for rule, c in (("line", -d / (d @ d)), ("ends", np.array([1, 0, -1]) / (lnw[2] - lnw[0]))):
            judge(f"A10 exponent of {col.split('-')[0].split('_')[-1] if col[0] == 'A' and '-' in col else 'absorption'}, {rule}", lnt @ c - a[pub], step(a[pub]) + h @ np.abs(c), 1, ball)
    fit, seen = (np.stack([a[f"{c}[{b}nm]"] for b in BANDS], 1) for c in ("AOD_Extinction-Total", "AOD_Coincident_Input"))
    with np.errstate(all="ignore"):
        ln = np.log(fit / seen)
        rms = 100 * np.sqrt((ln**2).mean(1))
        judge("A11 residual of the Sun, %, over 1 %", rms - a["Sun_Residual(%)"], step(a["Sun_Residual(%)"]) + 100 * np.sqrt(((step(fit) / fit + step(seen) / seen) ** 2).mean(1)), 1, ball)
    print(f"depolarisation of those of spheres, median by band: {[round(float(np.nanmedian(a[f'Depolarization_Ratio[{b}nm]'][ball])), 5) for b in BANDS]}, of the rest {[round(float(np.nanmedian(a[f'Depolarization_Ratio[{b}nm]'][~ball])), 5) for b in BANDS]}")

    # level 2 against level 1.5
    a2, p2 = load(folder, "inversion20"), load(folder, "phase20")
    for low, high, cols in ((a, a2, {"sizes": [f"{r:.6f}" for r in radii], "index, real": [f"Refractive_Index-Real_Part[{b}nm]" for b in BANDS], "index, imaginary": [f"Refractive_Index-Imaginary_Part[{b}nm]" for b in BANDS], "extinction": [f"AOD_Extinction-Total[{b}nm]" for b in BANDS], "albedo": [f"Single_Scattering_Albedo[{b}nm]" for b in BANDS], "asymmetry": [f"Asymmetry_Factor-Total[{b}nm]" for b in BANDS]}), (p, p2, {f"phase function {b}": [f"{q:.6f}[{b}nm]" for q in angle] for b in BANDS})):
        where = {k: i for i, k in enumerate(low["key"])}
        row = np.array([where.get(k, -1) for k in high["key"]])
        print(f"A12 level 2 has {len(row)} moments, {(row < 0).sum()} of them not at level 1.5")
        for name, c in cols.items():
            x, y = (np.stack([t[q] for q in c], 1) for t in (low, high))
            x, y = x[row[row >= 0]], y[row >= 0]
            both = np.isfinite(x) & np.isfinite(y)
            same = (x == y) | ~both
            far = np.abs(x - y)[both] / np.maximum(np.abs(y[both]), 1e-9)
            whole = same.all(1) & both.any(1)
            print(f"A12 {name:22} {both.any(1).sum():6} moments, equal to the last digit {100 * whole.sum() / max(both.any(1).sum(), 1):6.2f} %; the numbers there differ by 99 %: {np.quantile(far, 0.99):.1e}, most {far.max():.1e}; missing at level 2: {100 * (np.isfinite(x) & ~np.isfinite(y)).mean():.1f} %")
            OUT.append(dict(what=f"A12 {name}", equal=float(whole.sum() / max(both.any(1).sum(), 1)), q99=float(np.quantile(far, 0.99)), most=float(far.max())))
    Path(out).mkdir(parents=True, exist_ok=True)
    (Path(out) / "identities.json").write_text(json.dumps(OUT, indent=1))


RINGS = ((3.2, 6), (6, 10), (10, 30), (30, 80), (80, 120), (120, 180))  # as in 7.1


def one(job):
    """A retrieval of spheres by Mie: for each band and each rule of the ends, and with a radius 1 % larger."""
    import optics

    sizes, index, own, angle = job
    order = np.argsort(angle)
    out = np.full((3, len(BANDS), 3 + len(RINGS)), np.nan)
    wide = np.exp(np.arange(np.log(0.05) - STEP, np.log(15) + STEP + 1e-9, 0.02))
    padded = np.concatenate([[np.log(0.05) - STEP], np.log(RADII), [np.log(15) + STEP]]), np.concatenate([[0], sizes, [0]])
    for way, (r, dv) in enumerate(((FINE, np.interp(np.log(FINE), np.log(RADII), sizes)), (wide, np.interp(np.log(wide), *padded)), (FINE * 1.01, np.interp(np.log(FINE), np.log(RADII), sizes)))):
        for i, b in enumerate(BANDS):
            ext, sca, m = optics.ensemble(b / 1000, complex(index[0][i], -index[1][i]), r, dv, angle[order])
            f, theirs = m[0], own[i][order]
            mu, w = np.polynomial.legendre.leggauss(80)
            g = np.interp(np.degrees(np.arccos(mu)), angle[order], f) @ (w * mu) / 2
            rings = [np.log(f / theirs)[(angle[order] >= lo) & (angle[order] <= hi)].mean() for lo, hi in RINGS]
            out[way, i] = [ext, sca / ext, g, *rings]
    return out


def taken_balls(folder, first=0):
    """The retrievals of spheres that part B takes: eight a station, drawn by a hash. `first` 8: the next eight, for chain.py."""
    a, p = load(folder, "inversion15"), load(folder, "phase15")
    where = {k: i for i, k in enumerate(p["key"])}
    angle = np.array([float(n.split("[")[0]) for n in p if n.endswith("[440nm]") and n[0].isdigit()])
    sizes = np.stack([a[f"{r:.6f}"] for r in RADII], 1)
    index = np.stack([np.stack([a[f"Refractive_Index-{q}_Part[{b}nm]"] for b in BANDS], 1) for q in ("Real", "Imaginary")], 1)
    ext, ssa, g = (np.stack([a[f"{c}[{b}nm]"] for b in BANDS], 1) for c in ("AOD_Extinction-Total", "Single_Scattering_Albedo", "Asymmetry_Factor-Total"))
    f = np.stack([np.stack([p[f"{q:.6f}[{b}nm]"] for q in angle], 1) for b in BANDS], 1)
    whole = (a["Sphericity_Factor(%)"] >= 99) & np.isfinite(sizes).all(1) & np.isfinite(index).all((1, 2)) & np.isfinite(ext * ssa * g).all(1)
    taken = []
    for site in aeronet.AIR:
        mine = [i for i, k in enumerate(a["key"]) if k[0] == site and whole[i] and k in where and np.isfinite(f[where[k]]).all()]
        mine.sort(key=lambda i: hashlib.sha256("|".join(("K3", *a["key"][i])).encode()).digest())
        taken += mine[first : first + 8]
        print(f"{site}: {len(mine)} whole retrievals of spheres, {len(mine[first : first + 8])} taken")
    return a, taken, sizes, index, ext, ssa, g, f, where, angle


def balls(folder, first=0):
    """The same for chain.py: sizes, index, extinction, albedo, phase functions, angles."""
    a, taken, sizes, index, ext, ssa, _, f, where, angle = taken_balls(folder, first)
    return [(sizes[i], index[i], ext[i], ssa[i], f[where[a["key"][i]]], angle) for i in taken]


def spheres(folder, out):
    a, taken, sizes, index, ext, ssa, g, f, where, angle = taken_balls(folder)
    jobs = [(sizes[i], index[i], f[where[a["key"][i]]], angle) for i in taken]
    with ProcessPoolExecutor(4) as pool:
        got = np.array(list(pool.map(one, jobs)))
    ratio, albedo, tilt = got[..., 0] / ext[taken][:, None], got[..., 1] - ssa[taken][:, None], got[..., 2] - g[taken][:, None]
    say = lambda v: f"{np.median(v):+8.4f} ({np.quantile(v, 0.05):+.4f} to {np.quantile(v, 0.95):+.4f})"
    for way, name in enumerate(("ends cut at 0.05 and 15 um, as we do", "triangles beyond the ends, as in [D]", "ends cut, every radius 1 % larger")):
        print(f"\n{name}: ours against AERONET's, {len(taken)} retrievals; median (5 % to 95 %)")
        for i, b in enumerate(BANDS):
            print(f"  {b} nm: extinction - 1 {say(ratio[:, way, i] - 1)}  albedo {say(albedo[:, way, i])}  asymmetry {say(tilt[:, way, i])}")
            print("          ln P by ring " + "  ".join(f"{lo}-{hi}: {say(got[:, way, i, 3 + r])}" for r, (lo, hi) in enumerate(RINGS)))
    for way, name in ((0, "ends cut"), (1, "triangles beyond")):
        worst = np.abs(np.median(ratio[:, way], 0) - 1).max()
        print(f"\n{name}: the median of extinction is off by at most {100 * worst:.2f} % in any band:", "no wrong factor" if worst <= 0.05 else "A WRONG FACTOR")
    Path(out).mkdir(parents=True, exist_ok=True)
    np.savez(Path(out) / "spheres.npz", got=got, ratio=ratio, albedo=albedo, tilt=tilt, who=np.array(["|".join(a["key"][i]) for i in taken]))


if __name__ == "__main__":
    dict(identities=identities, spheres=spheres)[sys.argv[1]](*sys.argv[2:])
