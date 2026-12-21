"""What changes the colour of the Moon seen from the ground, and by how much.

Run from the repository root:  lab/.venv/Scripts/python -I lab/moon-colour/experiment.py
Writes lab/moon-colour/out/{results.json, report.md, sensitivity.png, sites.png}.

The observable is the CIE 1976 u'v' of the direct moonlight at the entrance of the eye (before any adaptation).
Δu'v' 0.004 is a screening threshold borrowed from the budget of eye.colour (spec/semantics.ts). It is not this
observable's tolerance: eye.colour is the displayed colour, after the cone response, CAT02 and the display mapping.
"""
import json
import sys
from collections import defaultdict
from dataclasses import replace
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import numpy as np  # noqa: E402

import optics as o  # noqa: E402

OUT = HERE / "out"
OUT.mkdir(exist_ok=True)
AERONET = HERE / "data" / "aeronet"
SITES = ["Kyiv", "GSFC", "Beijing-CAMS", "Izana", "Mauna_Loa", "Tamanrasset_INM"]
ELEVATIONS = [90, 45, 30, 20, 10, 5, 3, 2]
THRESHOLD = 0.004
G_FULL = 7.0  # phase angle of a near-full Moon, deg


# ---------------------------------------------------------------------------------------------------- data ---
def read_table(path: Path):
    lines = path.read_text(encoding="latin-1").splitlines()
    head = next((i for i, l in enumerate(lines) if l.startswith("AERONET_Site,")), None)
    if head is None:
        return [], []
    cols = lines[head].split(",")
    rows = [l.split(",") for l in lines[head + 1:] if l.count(",") >= len(cols) - 2]
    return cols, rows


def value(row, cols, name):
    try:
        v = float(row[cols.index(name)])
    except (ValueError, IndexError):
        return None
    return None if v <= -998 else v


def daily(site: str):
    """Clear-sky daily means (Level 2.0): τ550, Ångström 440–675, precipitable water, month, elevation."""
    cols, rows = read_table(AERONET / f"{site}_daily.txt")
    days = []
    for r in rows:
        t675 = value(r, cols, "AOD_675nm")
        t500 = value(r, cols, "AOD_500nm")
        t440 = value(r, cols, "AOD_440nm")
        pw = value(r, cols, "Precipitable_Water(cm)")
        alpha = value(r, cols, "440-675_Angstrom_Exponent") or value(r, cols, "440-870_Angstrom_Exponent")
        if t675 is None or pw is None or alpha is None:
            continue
        if t500 is not None:
            a = -np.log(t500 / t675) / np.log(500 / 675) if t500 > 0 and t675 > 0 else alpha
            t550 = t500 * (550 / 500) ** -a
        elif t440 is not None:
            a = -np.log(t440 / t675) / np.log(440 / 675) if t440 > 0 and t675 > 0 else alpha
            t550 = t440 * (550 / 440) ** -a
        else:
            continue
        if not (0 < t550 < 5):
            continue
        month = int(r[cols.index("Date(dd:mm:yyyy)")].split(":")[1])
        days.append(dict(aod=t550, alpha=alpha, pw=pw, month=month,
                         elev_m=float(r[cols.index("Site_Elevation(m)")])))
    return days


def gas_columns_2019(site: str):
    """Representative ozone and NO2 columns per month: AERONET's OMI-based values over ten days of each month of 2019.
    One year, not a multi-year climatology. E2 uses the same columns for the real day and for every representation,
    so E2 measures no day-to-day error in the gases (E1's ranges cover them)."""
    o3, no2 = {}, {}
    for m in range(1, 13):
        cols, rows = read_table(AERONET / f"{site}_pts_{m}.txt")
        a = [value(r, cols, "Ozone(Dobson)") for r in rows]
        b = [value(r, cols, "NO2(Dobson)") for r in rows]
        a, b = [x for x in a if x], [x for x in b if x is not None]
        if a:
            o3[m], no2[m] = float(np.mean(a)), float(np.mean(b))
    for m in range(1, 13):  # fill a missing month from its neighbours
        if m not in o3:
            near = sorted(o3, key=lambda k: min(abs(k - m), 12 - abs(k - m)))[:2]
            o3[m] = float(np.mean([o3[k] for k in near]))
            no2[m] = float(np.mean([no2[k] for k in near]))
    return o3, no2


def column_of(day, ground_km, o3, no2):
    return o.Column(pressure_pa=o.pressure_at(ground_km * 1000), ground_km=ground_km, aod550=day["aod"],
                    angstrom=day["alpha"], ozone_du=o3, water_cm=day["pw"], no2_du=no2)


# ------------------------------------------------------------------------------------------------------ E1 ---
def e1_sensitivity(pooled):
    q = lambda k, p: float(np.percentile([d[k] for d in pooled], p))
    base = o.Column(aod550=q("aod", 50), angstrom=q("alpha", 50), water_cm=q("pw", 50), no2_du=0.2)
    factors = {
        # name: (low column, high column, range text)
        "Aerosol depth τ550": (replace(base, aod550=q("aod", 5)), replace(base, aod550=q("aod", 95)),
                               f"{q('aod', 5):.3f} → {q('aod', 95):.2f} (AERONET p5–p95)"),
        "Ångström exponent": (replace(base, angstrom=q("alpha", 5)), replace(base, angstrom=q("alpha", 95)),
                              f"{q('alpha', 5):.2f} → {q('alpha', 95):.2f} (AERONET p5–p95)"),
        "Ozone column": (replace(base, ozone_du=250), replace(base, ozone_du=450), "250 → 450 DU"),
        "Water vapour": (replace(base, water_cm=0.0), replace(base, water_cm=q("pw", 95)),
                         f"0 → {q('pw', 95):.1f} cm (AERONET p95)"),
        "NO₂ column": (replace(base, no2_du=0.0), replace(base, no2_du=4.0), "0 → 4 DU (polluted day)"),
        "Air column (site 0 → 3.4 km)": (base, replace(base, ground_km=3.4, pressure_pa=o.pressure_at(3400)),
                                         "sea level → Mauna Loa, same aerosol"),
        "Surface pressure (weather)": (replace(base, pressure_pa=99000), replace(base, pressure_pa=103500),
                                       "990 → 1035 hPa"),
        "Aerosol scale height": (replace(base, aerosol_h_km=1.2), replace(base, aerosol_h_km=3.0),
                                 "1.2 → 3 km (lifted dust)"),
    }
    rows = []
    for name, (lo, hi, text) in factors.items():
        d = [o.duv(o.moon_through(lo, e, G_FULL), o.moon_through(hi, e, G_FULL)) for e in ELEVATIONS]
        dm = [o.magnitudes(o.moon_through(lo, e, G_FULL), o.moon_through(hi, e, G_FULL)) for e in ELEVATIONS]
        rows.append(dict(factor=name, range=text, duv=d, dmag=dm))
    # The Moon itself (above the air): ROLO's colour over the phase angle, and waxing vs waning.
    top = lambda g, phi=None: o.moon_spectrum(g, phi_deg=(g if phi is None else phi))
    rows.append(dict(factor="Phase angle (ROLO)", range="7° → 90°",
                     duv=[o.duv(top(7), top(90))] * len(ELEVATIONS), dmag=[None] * len(ELEVATIONS)))
    rows.append(dict(factor="Waxing vs waning (ROLO Φ)", range="Φ = −60° vs +60° at g = 60°",
                     duv=[o.duv(top(60, -60), top(60, 60))] * len(ELEVATIONS), dmag=[None] * len(ELEVATIONS)))
    # The airmass itself, for scale: zenith vs elevation e under the median column.
    rows.append(dict(factor="Elevation itself (zenith → e)", range="median column",
                     duv=[o.duv(o.moon_through(base, 90, G_FULL), o.moon_through(base, e, G_FULL)) for e in ELEVATIONS],
                     dmag=[o.magnitudes(o.moon_through(base, 90, G_FULL), o.moon_through(base, e, G_FULL)) for e in ELEVATIONS]))
    # What the renderer leaves out today, against a median day.
    missing = []
    for name, col in [("water vapour (median)", replace(o.RENDERER, water_cm=q("pw", 50))),
                      ("water vapour (p95)", replace(o.RENDERER, water_cm=q("pw", 95))),
                      ("NO₂ 0.2 DU (clean)", replace(o.RENDERER, no2_du=0.2)),
                      ("NO₂ 1.2 DU (Beijing monthly mean)", replace(o.RENDERER, no2_du=1.2))]:
        missing.append(dict(what=name, duv=[o.duv(o.moon_through(o.RENDERER, e, G_FULL), o.moon_through(col, e, G_FULL))
                                            for e in ELEVATIONS]))
    # transmission() always applies the O2 bands; divide them out to see what they add.
    missing.append(dict(what="O₂ A and B bands", duv=[
        o.duv(o.moon_spectrum(G_FULL) * o.transmission(o.RENDERER, e) / o.transmission(o.RENDERER, e, parts=True)[1]["mixed"],
              o.moon_through(o.RENDERER, e, G_FULL)) for e in ELEVATIONS]))
    return dict(base=base.__dict__, elevations=ELEVATIONS, factors=rows, missing=missing)


# ------------------------------------------------------------------------------------------------------ E2 ---
def e2_sites(per_site, gases):
    elevs = [30, 10, 5]
    out = {}
    clim = {}
    for site, days in per_site.items():
        ground = days[0]["elev_m"] / 1000
        o3, no2 = gases[site]
        med = lambda ds, k: float(np.median([d[k] for d in ds]))
        annual = dict(aod=med(days, "aod"), alpha=med(days, "alpha"), pw=med(days, "pw"))
        monthly = {}
        for m in range(1, 13):
            ds = [d for d in days if d["month"] == m] or days
            monthly[m] = dict(aod=med(ds, "aod"), alpha=med(ds, "alpha"), pw=med(ds, "pw"))
        clim[site] = (ground, monthly, o3, no2)
        reps = {
            "renderer now": lambda d, m: o.renderer_column(ground),
            "site annual median": lambda d, m: column_of(annual, ground, float(np.mean(list(o3.values()))),
                                                         float(np.mean(list(no2.values())))),
            "site monthly median": lambda d, m: column_of(monthly[m], ground, o3[m], no2[m]),
        }
        res = {e: defaultdict(list) for e in elevs}
        truth_uv = {e: [] for e in elevs}
        banded_err = []
        for d in days:
            truth = column_of(d, ground, o3[d["month"]], no2[d["month"]])
            for e in elevs:
                t = o.moon_through(truth, e, G_FULL)
                truth_uv[e].append(o.uv(t))
                for name, rep in reps.items():
                    res[e][name].append(o.duv(t, o.moon_through(rep(d, d["month"]), e, G_FULL)))
                if e == 5:
                    banded_err.append(float(np.hypot(*(o.banded_uv(truth, e, G_FULL) - o.uv(t)))))
        summary = {}
        for e in elevs:
            uvs = np.array(truth_uv[e])
            centre = np.median(uvs, axis=0)
            spread = np.hypot(*(uvs - centre).T)
            summary[e] = dict(
                day_spread_p50=float(np.median(spread)), day_spread_p95=float(np.percentile(spread, 95)),
                **{name: dict(p50=float(np.median(v)), p95=float(np.percentile(v, 95)),
                              within=float(np.mean(np.array(v) <= THRESHOLD))) for name, v in res[e].items()})
        out[site] = dict(days=len(days), ground_km=ground,
                         aod_p5_p50_p95=[float(np.percentile([d["aod"] for d in days], p)) for p in (5, 50, 95)],
                         alpha_p50=med(days, "alpha"), pw_p50=med(days, "pw"),
                         ozone_range=[min(o3.values()), max(o3.values())], no2_range=[min(no2.values()), max(no2.values())],
                         by_elevation=summary, banded_error_max_5deg=float(np.max(banded_err)))
    # The same day rendered with another place's monthly climatology: the price of the wrong place.
    cross = {}
    for a, days in per_site.items():
        ga = days[0]["elev_m"] / 1000
        o3a, no2a = gases[a]
        cross[a] = {}
        for b in per_site:
            _, mb, o3b, no2b = clim[b]
            errs = []
            for d in days[::3]:
                t = o.moon_through(column_of(d, ga, o3a[d["month"]], no2a[d["month"]]), 10, G_FULL)
                r = o.moon_through(column_of(mb[d["month"]], ga, o3b[d["month"]], no2b[d["month"]]), 10, G_FULL)
                errs.append(o.duv(t, r))
            cross[a][b] = float(np.median(errs))
    return dict(elevations=elevs, sites=out, wrong_place_p50_10deg=cross)


# ------------------------------------------------------------------------------------------------------ E3 ---
def e3_geometry():
    """Where the sub-lunar point is, and where the ray to the Moon actually crosses the air."""
    d_moon = 384400.0
    rows = []
    for e in [90, 60, 45, 30, 20, 10, 5, 2]:
        er = np.radians(e)
        parallax = np.degrees(np.arcsin(o.EARTH_R_KM * np.cos(er) / d_moon))
        arc = 90 - e - parallax  # geocentric angle observer → sub-lunar point
        reach = {}
        for top in (2.0, 12.0):  # boundary layer, troposphere: horizontal distance where the ray leaves the layer
            s = np.sqrt((o.EARTH_R_KM + top) ** 2 - (o.EARTH_R_KM * np.cos(er)) ** 2) - o.EARTH_R_KM * np.sin(er)
            reach[top] = float(o.EARTH_R_KM * np.arctan2(s * np.cos(er), o.EARTH_R_KM + s * np.sin(er)))
        rows.append(dict(elevation=e, sublunar_km=float(np.radians(max(arc, 0)) * o.EARTH_R_KM),
                         boundary_layer_km=reach[2.0], troposphere_km=reach[12.0]))
    return dict(rows=rows, sublunar_latitude_limit_deg=23.44 + 5.15)


# ----------------------------------------------------------------------------------------------------- plot ---
SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]
INK, INK2, GRID_INK = "#191919", "#666666", "#e6e6e6"


def plots(r1, r2):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update({"font.size": 10, "axes.edgecolor": INK2, "axes.labelcolor": INK, "xtick.color": INK2,
                         "ytick.color": INK2, "text.color": INK})
    fig, ax = plt.subplots(figsize=(9, 7.2), dpi=150)
    moon_own = {"Phase angle (ROLO)", "Waxing vs waning (ROLO Φ)"}
    keep = [f for f in r1["factors"] if f["factor"] != "Elevation itself (zenith → e)" and f["factor"] not in moon_own]
    keep.sort(key=lambda f: -f["duv"][ELEVATIONS.index(10)])
    for i, f in enumerate(keep):  # eight atmospheric factors, slots 1–8 in fixed order
        ax.plot(ELEVATIONS, np.maximum(f["duv"], 1e-6), "-", color=SERIES[i], lw=2,
                marker="o", ms=4, label=f"{f['factor']}: {f['range']}")
    for f in r1["factors"]:  # the Moon's own colour does not depend on elevation: grey references, named in place
        if f["factor"] in moon_own:
            ax.axhline(f["duv"][0], color=INK2, lw=1.2, ls="--")
            ax.text(95, f["duv"][0] * 1.1, f"{f['factor']}, {f['range']}", ha="left", va="bottom", color=INK2, fontsize=8)
    ax.axhline(THRESHOLD, color=INK, lw=1, ls=":")
    ax.text(2.05, THRESHOLD * 0.88, "Δu′v′ 0.004: screening threshold (eye.colour budget)", ha="right", va="top", color=INK, fontsize=8)
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xticks(ELEVATIONS)
    ax.set_xticks([], minor=True)
    ax.set_xticklabels([f"{e}°" for e in ELEVATIONS])

    ax.set_ylim(1e-5, 0.2)
    ax.set_xlabel("Apparent elevation of the Moon")
    ax.set_ylabel("Δu′v′ of the moonlight across the factor's range")
    ax.grid(True, which="major", color=GRID_INK, lw=0.8)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.legend(fontsize=8, frameon=False, loc="upper left", bbox_to_anchor=(0, -0.12), ncol=2)
    ax.set_title("What moves the colour of a near-full Moon (one factor at a time, others at the median)",
                 fontsize=11, loc="left")
    ax.set_xlim(95, 1.9)
    fig.tight_layout()
    fig.savefig(OUT / "sensitivity.png")
    plt.close(fig)

    fig, axes = plt.subplots(1, 3, figsize=(11, 4.2), dpi=150, sharey=True)
    reps = ["renderer now", "site annual median", "site monthly median"]
    sites = list(r2["sites"])
    for ax, e in zip(axes, r2["elevations"]):
        y = np.arange(len(sites))
        for k, rep in enumerate(reps):
            p50 = [r2["sites"][s]["by_elevation"][e][rep]["p50"] for s in sites]
            p95 = [r2["sites"][s]["by_elevation"][e][rep]["p95"] for s in sites]
            off = (k - 1) * 0.22
            ax.hlines(y + off, p50, p95, color=SERIES[k], lw=2)
            ax.plot(p50, y + off, "o", color=SERIES[k], ms=6, label=f"{rep} (dot p50, line to p95)" if e == 30 else None)
        ax.axvline(THRESHOLD, color=INK, lw=1, ls=":")
        ax.set_xscale("log")
        ax.set_xlim(1e-4, 0.3)
        ax.set_title(f"Moon at {e}°", fontsize=10, loc="left")
        ax.set_yticks(y)
        ax.set_yticklabels(sites)
        ax.grid(True, axis="x", color=GRID_INK, lw=0.8)
        for s in ("top", "right"):
            ax.spines[s].set_visible(False)
        ax.set_xlabel("Δu′v′ from the real day")
    axes[0].legend(fontsize=7.5, frameon=False, loc="lower left", bbox_to_anchor=(0, 1.08), ncol=1)
    fig.suptitle("Error of each way to hold the atmosphere, over real clear days (AERONET L2.0, 2012–2025)",
                 x=0.01, ha="left", fontsize=11)
    fig.tight_layout()
    fig.savefig(OUT / "sites.png")
    plt.close(fig)


# --------------------------------------------------------------------------------------------------- report ---
def report(r1, r2, r3):
    f = lambda x: f"{x:.4f}"
    lines = ["# Moon colour lab: results", "", "Generated by experiment.py. Δu′v′ (CIE 1976) of direct moonlight at "
             f"the entrance of the eye; bold above the screening threshold {THRESHOLD}, borrowed from the budget of "
             "eye.colour (not a tolerance of this observable). Ozone and NO₂ in E2: 2019 monthly representative "
             "columns, the same for the real day and every representation.", "", "## E1. One factor at a time (near-full Moon, g = 7°)", "",
             "| Factor | Range | " + " | ".join(f"{e}°" for e in ELEVATIONS) + " |",
             "|---|---|" + "---|" * len(ELEVATIONS)]
    for row in r1["factors"]:
        lines.append(f"| {row['factor']} | {row['range']} | " + " | ".join(
            (f"**{f(v)}**" if v > THRESHOLD else f(v)) for v in row["duv"]) + " |")
    lines += ["", "Brightness change over the same ranges (Δmag, photopic):", "",
              "| Factor | " + " | ".join(f"{e}°" for e in ELEVATIONS) + " |", "|---|" + "---|" * len(ELEVATIONS)]
    for row in r1["factors"]:
        if row["dmag"][0] is not None:
            lines.append(f"| {row['factor']} | " + " | ".join(f"{v:+.3f}" for v in row["dmag"]) + " |")
    lines += ["", "What the renderer leaves out, against its own CLEAR_SKY:", "",
              "| Missing | " + " | ".join(f"{e}°" for e in ELEVATIONS) + " |", "|---|" + "---|" * len(ELEVATIONS)]
    for row in r1["missing"]:
        lines.append(f"| {row['what']} | " + " | ".join((f"**{f(v)}**" if v > THRESHOLD else f(v)) for v in row["duv"]) + " |")
    lines += ["", "## E2. Real clear days at six sites", ""]
    lines += ["| Site | days | ground km | τ550 p5/p50/p95 | α p50 | PW cm p50 | O₃ DU (months) | NO₂ DU (months) | 16-band error at 5° (max) |",
              "|---|---|---|---|---|---|---|---|---|"]
    for s, v in r2["sites"].items():
        a = v["aod_p5_p50_p95"]
        lines.append(f"| {s} | {v['days']} | {v['ground_km']:.2f} | {a[0]:.3f} / {a[1]:.3f} / {a[2]:.2f} | "
                     f"{v['alpha_p50']:.2f} | {v['pw_p50']:.2f} | {v['ozone_range'][0]:.0f}–{v['ozone_range'][1]:.0f} | "
                     f"{v['no2_range'][0]:.2f}–{v['no2_range'][1]:.2f} | {v['banded_error_max_5deg']:.5f} |")
    for e in r2["elevations"]:
        lines += ["", f"Moon at {e}°: Δu′v′ from the real day, p50 / p95 / share of days within {THRESHOLD}", "",
                  "| Site | spread of days p50/p95 | renderer now | site annual median | site monthly median |",
                  "|---|---|---|---|---|"]
        for s, v in r2["sites"].items():
            b = v["by_elevation"][e]
            cell = lambda k: f"{f(b[k]['p50'])} / {f(b[k]['p95'])} / {b[k]['within']:.0%}"
            lines.append(f"| {s} | {f(b['day_spread_p50'])} / {f(b['day_spread_p95'])} | {cell('renderer now')} | "
                         f"{cell('site annual median')} | {cell('site monthly median')} |")
    sites = list(r2["wrong_place_p50_10deg"])
    lines += ["", "A site's real days (rows) drawn with another site's monthly medians and 2019 gas columns (columns), Moon at 10°, "
              "median Δu′v′:", "", "| day at ↓ / climate of → | " + " | ".join(sites) + " |", "|---|" + "---|" * len(sites)]
    for a in sites:
        lines.append(f"| {a} | " + " | ".join(f(r2["wrong_place_p50_10deg"][a][b]) for b in sites) + " |")
    lines += ["", "## E3. Where the light actually passes", "",
              f"The sub-lunar latitude is the Moon's declination, never beyond ±{r3['sublunar_latitude_limit_deg']:.1f}°.",
              "", "| Elevation | observer → sub-lunar point, km | ray leaves 2 km layer at, km | ray leaves 12 km at, km |",
              "|---|---|---|---|"]
    for r in r3["rows"]:
        lines.append(f"| {r['elevation']}° | {r['sublunar_km']:.0f} | {r['boundary_layer_km']:.1f} | {r['troposphere_km']:.0f} |")
    (OUT / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    per_site = {s: daily(s) for s in SITES}
    gases = {s: gas_columns_2019(s) for s in SITES}
    pooled = [d for ds in per_site.values() for d in ds]
    print("days per site:", {s: len(v) for s, v in per_site.items()})
    r1 = e1_sensitivity(pooled)
    print("E1 done")
    r2 = e2_sites(per_site, gases)
    print("E2 done")
    r3 = e3_geometry()
    (OUT / "results.json").write_text(json.dumps(dict(e1=r1, e2=r2, e3=r3), indent=1, default=float), encoding="utf-8")
    report(r1, r2, r3)
    plots(r1, r2)
    print(f"wrote {OUT / 'report.md'}")


if __name__ == "__main__":
    main()
