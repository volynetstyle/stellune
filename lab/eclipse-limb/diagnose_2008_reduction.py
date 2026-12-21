"""2008 Aug 16: how far apart can the published curve and the model's ratio be, before any atmosphere?

The comparison takes the published curve (García Muñoz et al. 2011, supplement Fig. I) as E_umbra/E_penumbra
normalised at 742.5 nm. These terms could separate the two without any change in the Earth's air; each is bounded
here, without a new 72-sector run:

1. Solar limb darkening. The lab uses a grey linear law (u = 0.6, PREREGISTRATION.md); the renderer, and the Sun, have
   a chromatic one (src/physics/sources.ts: Eddington–Barbier with a Planck source). A partly hidden Sun shows mostly
   its limb, which is redder, so the law changes the colour of both the penumbral reference and the refracted umbra.
   - The reference (e = 0.86–0.95°) is computed exactly for its unbent light: the solar disc outside the Earth's,
     seen from each reference point.
   - The umbra's refracted light is estimated with limb.py's clear-sky rays at the umbra's distance. The weight of
     each part of the solar disc is set by the rays' transmission, not by the day's air.
2. Pallé et al.'s polynomial. If the published curve carries their fourth-order fit to the continuum of a
   penumbra/full-Moon ratio (of the South region, after 22:44), it carries that ratio's colour. Its bound: the
   largest colour, normalised at 742.5 nm, of the penumbra/full-Moon ratio anywhere in the penumbra (e = 0.68–1.20°),
   with the chromatic law.
3. The two regions' reflectance (a southern umbra region, a northern penumbra region, both highlands near the poles):
   not computed here; see the README for the order of magnitude.
4. The reading of the curve: half the line width (observed/2008-08-16_spectrum.json), at each band and at 742.5 nm.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/diagnose_2008_reduction.py      (writes out/diagnose_2008_reduction.json)
"""
import csv
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import limb as L  # noqa: E402
from compare import COMPARED_2008, NORM_2008, OBS, PRED  # noqa: E402

HERE = Path(__file__).resolve().parent
GEO = json.loads((HERE / "inputs" / "geometry.json").read_text(encoding="utf-8"))["cases"]["2008-08-16"]
NM = np.array(COMPARED_2008 + [NORM_2008])
MU = np.linspace(0.0, 1.0, 4001)


def chromatic(nm, mu, teff=5772.0):
    """src/physics/sources.ts limbDarkening: I(μ)/I(1)."""
    k = 14387768.8 / (nm * teff)
    x = lambda t: k / (0.75 * (t + 2.0 / 3.0)) ** 0.25
    return np.expm1(x(1.0)) / np.expm1(x(np.maximum(0.0, mu)))


def grey(mu):
    return 1.0 - L.U_LIMB * (1.0 - mu)


def visible_share(law, x, Q, RS, n=4000):
    """The share of the solar disc's light (radius RS, centred at x in the plane at the Moon) outside a disc of
    radius Q centred at 0, for a limb-darkening law(μ)."""
    rho = (np.arange(n) + 0.5) / n
    mu = np.sqrt(1.0 - rho * rho)
    r = rho * RS
    with np.errstate(divide="ignore", invalid="ignore"):
        c = (Q * Q - x * x - r * r) / (2.0 * x * r)
    frac = np.arccos(np.clip(c, -1.0, 1.0)) / np.pi  # the share of the ring of radius r outside the Earth's disc
    w = law(mu) * rho
    return float((w * frac).sum() / w.sum())


def plane(D, sun_km):
    S = np.arcsin(L.SUN_RADIUS / sun_km)
    return D * S, (1.0 + D / sun_km)


def reference_factor(points, sun_km, h_opaque):
    """Per reference point: chromatic over grey visible share, per wavelength (unbent light only)."""
    out = []
    for p in points:
        RS, k = plane(p["D_km"], sun_km)
        Q = (L.R + h_opaque) * k
        g = visible_share(grey, p["x_km"], Q, RS)
        out.append([visible_share(lambda mu, nm=nm: chromatic(nm, mu), p["x_km"], Q, RS) / g for nm in NM])
    return np.array(out)


def umbra_factor(x, D, sun_km):
    """Chromatic over grey refracted light at the umbra (limb.py's clear sky and ring integral, any law)."""
    r = L.rays()
    RS, k = plane(D, sun_km)
    out = []
    for nm in NM:
        b = int(np.argmin(np.abs(L.BANDS - nm)))
        q = r["p"][b] * k - D * r["delta"][b]
        T = np.exp(-r["tau"][b])
        dp = np.gradient(r["p"][b])
        vals = []
        for law in (lambda mu: chromatic(nm, mu), grey):
            mean = 2.0 * np.trapezoid(law(MU) * MU, MU)
            vals.append(np.sum(T * r["p"][b] * dp * ring(q, x, RS, law)) / mean)
        out.append(vals[0] / vals[1])
    return np.array(out)


def ring(q, x, RS, law):
    """limb.ring with any limb-darkening law."""
    q = np.abs(q)[:, None]
    with np.errstate(divide="ignore", invalid="ignore"):
        c = (q * q + x * x - RS * RS) / (2.0 * q * max(x, 1e-9))
    a = np.arccos(np.clip(np.nan_to_num(c, nan=-2.0), -1.0, 1.0))
    v = 0.5 * (L.GL_X + 1.0)
    phi = a * 0.5 * (1.0 - np.cos(np.pi * v))[None, :]
    w = a * 0.5 * np.pi * np.sin(np.pi * v)[None, :] * 0.5 * L.GL_W[None, :]
    rho2 = np.clip((q * q + x * x - 2.0 * q * x * np.cos(phi)) / (RS * RS), 0.0, 1.0)
    return 2.0 * np.sum(law(np.sqrt(1.0 - rho2)) * w, axis=1)


def shape_db(f):
    """log10 of a factor per wavelength, normalised at 742.5 nm (the last), at the compared bands."""
    f = np.asarray(f)
    return np.log10(f[..., :-1] / f[..., -1:])


def main():
    sun_km = GEO["penumbra"]["sun_km"]
    ref = json.loads((PRED / "2008_08_16_penumbra_north.json").read_text(encoding="utf-8"))["points"]
    umb = json.loads((PRED / "2008_08_16_umbra.json").read_text(encoding="utf-8"))["points"]
    out = {"bands_nm": COMPARED_2008}
    # 1. limb darkening: the model's shape would change by log10 f_umbra − log10 f_ref (normalised)
    f_ref = {h: reference_factor(ref, sun_km, h) for h in (0.0, 15.0, 30.0)}
    f_umb = umbra_factor(float(np.median([p["x_km"] for p in umb])), float(np.median([p["D_km"] for p in umb])),
                         GEO["umbra"]["sun_km"])
    ld = {f"opaque_to_{h:g}_km": (shape_db(f_umb)[None, :] - shape_db(f)).tolist() for h, f in f_ref.items()}
    out["limb_darkening"] = {"reference_only_median": {f"opaque_to_{h:g}_km": np.median(-shape_db(f), 0).tolist()
                                                       for h, f in f_ref.items()},
                             "umbra_only": shape_db(f_umb).tolist(),
                             "net_change_of_model_shape_median": {k: np.median(np.array(v), 0).tolist() for k, v in ld.items()}}
    # 2. the polynomial's possible colour: penumbra/full-Moon anywhere in the penumbra, chromatic law
    D, s = GEO["penumbra"]["moon"]["distance_km"], sun_km
    RS, k = plane(D, s)
    worst = np.zeros(len(COMPARED_2008))
    rows = []
    for e in np.linspace(0.70, 1.20, 26):
        x = D * np.sin(np.radians(e))
        f = np.array([visible_share(lambda mu, nm=nm: chromatic(nm, mu), x, L.R * k, RS) for nm in NM])
        if f[-1] <= 0:
            continue
        c = shape_db(f)
        rows.append({"e_deg": float(e), "visible_742": float(f[-1]), "colour_db": c.tolist()})
        worst = np.where(np.abs(c) > np.abs(worst), c, worst)
    out["polynomial_bound"] = {"largest_colour_db": worst.tolist(), "by_e": rows}
    # 4. the reading
    meta = json.loads((OBS / "2008-08-16_spectrum.json").read_text(encoding="utf-8"))
    rows = list(csv.DictReader((OBS / "2008-08-16_spectrum.csv").open(encoding="utf-8")))
    spec = {float(r["wavelength_nm"]): float(r["relative_flux"]) for r in rows}
    half = meta["line_width_in_value"] / 2
    reading = [float(np.log10(1 + half / spec[nm]) + np.log10(1 + half / spec[NORM_2008])) for nm in COMPARED_2008]
    out["reading_bound_db"] = reading
    # the residual it is set against
    diag = json.loads((HERE / "out" / "diagnose_2008.json").read_text(encoding="utf-8"))
    r = np.array(list(diag["median_by_band"]["r"].values()))
    net = np.array(out["limb_darkening"]["net_change_of_model_shape_median"]["opaque_to_15_km"])
    total = np.abs(net) + np.abs(worst) + np.array(reading)
    out["residual_corrected_reference"] = r.tolist()
    out["sum_of_bounds_db_without_reflectance"] = total.tolist()
    out["residual_if_limb_darkening_were_chromatic"] = (r - net).tolist()
    (HERE / "out" / "diagnose_2008_reduction.json").write_text(json.dumps(out, indent=1) + "\n", newline="\n")
    fmt = lambda v: "  ".join(f"{x:+6.3f}" for x in v)
    print("bands                         ", "  ".join(f"{b:>6.1f}" for b in COMPARED_2008))
    print("residual (corrected ref)      ", fmt(r))
    for h in ("0", "15", "30"):
        print(f"limb darkening, opaque {h:>2s} km  ", fmt(out["limb_darkening"]["net_change_of_model_shape_median"][f"opaque_to_{h}_km"]))
    print("  of which the umbra          ", fmt(out["limb_darkening"]["umbra_only"]))
    print("polynomial's largest colour   ", fmt(worst))
    print("reading                       ", fmt(reading))
    print("sum of bounds (no reflectance)", fmt(total))


if __name__ == "__main__":
    main()
