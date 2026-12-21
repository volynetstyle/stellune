"""The eclipsed Moon's light through the real limb: PREREGISTRATION.md's model.

The limb ring is cut into 72 sectors, 5° of position angle each, centred on the terminator points of
inputs/geometry.json. Each sector's air is locally spherically symmetric, with its own profiles:
- air and ozone from MERRA-2's column at the point (fetch_merra2.py), the tropopause from its temperatures (WMO);
- stratospheric aerosol from GloSSAC at the point's latitude (fetch_glossac.py), from that tropopause up, its particle
  size per height from the 525/1020 nm extinction ratio (lognormal sulphate, σg = 1.6), split over SIZE_MID's bins;
- tropospheric aerosol: MERRA-2's column AOD less GloSSAC's stratospheric part, over the renderer's boundary-layer and
  free-troposphere shapes (from the ground up), with MERRA-2's Ångström exponent;
- its limb radius: the WGS84 ellipsoid's outline seen along the shadow's axis, at the sector's position angle.

The direct light (limb.py's integral): each sector's rays land on the arcs where they see the solar disc, limited to
the sector's own azimuths. The scattered light (diffuse.py's single scattering): one azimuth node per sector, with
that sector's rays, sunlight columns and source.

Left out, as PREREGISTRATION.md says: the rays' horizontal travel through the air, water vapour, O₂ and O₂–O₂, and
multiple scattering. Clouds are outside the model: a historical day's weather is not part of Stellune's scene. The
ellipsoid enters to first order in ΔR/R: a sector's rays keep the bending and depth of the mean sphere's and only move
out by its ΔR.

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/realsky.py witness            (out/realsky_witness.json)
      lab/.venv/Scripts/python -I lab/eclipse-limb/realsky.py [--ozone k] [--parts] ["<moment>" ...]   (out/realsky/; all by default)
The full run takes an hour or more: it goes to CI (.github/workflows/lab.yml), one moment per job.
"""
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import diffuse as Dm  # noqa: E402
import limb as L  # noqa: E402
import ozone  # noqa: E402

HERE = Path(__file__).resolve().parent
INPUTS = HERE / "inputs"
R, st = L.R, L.st
SECTORS = 72
WIDTH = 2 * np.pi / SECTORS
SIZE_EDGES = np.geomspace(0.05, 1.0, 9)  # r_eff, µm: PREREGISTRATION's range in 8 bins, optics at each bin's middle
SIZE_MID = np.sqrt(SIZE_EDGES[1:] * SIZE_EDGES[:-1])
WGS84_A, WGS84_B = 6378.137, 6356.752314
K_B, G0, R_DRY = 1.380649e-23, 9.80665, 287.05
M_AIR, M_O3 = 28.9644e-3, 47.9982e-3
CLEAR = st.CLEAR_SKY
GEOMETRY = json.loads((INPUTS / "geometry.json").read_text(encoding="utf-8"))["cases"]
NARROW_HALF_NM = 5.0  # the 2011 filters: the paper gives no width


# ---- the cases' moments -------------------------------------------------------------------------------------------
def moments():
    """label → (geometry, MERRA-2 file, GloSSAC file), as fetch_merra2.events() names them."""
    out = {}
    for side in ("W", "E"):
        for when, at in GEOMETRY[f"2011-06-15 {side}"]["at"].items():
            out[f"2011-06-15 {side} {when}"] = at
    out["2008-08-16 umbra"] = GEOMETRY["2008-08-16"]["umbra"]
    out["2008-08-16 penumbra"] = GEOMETRY["2008-08-16"]["penumbra"]
    out["2019-01-21"] = GEOMETRY["2019-01-21"]
    return {k: (g, INPUTS / "merra2" / (k.replace("-", "_").replace(" ", "_") + ".npz"),
                INPUTS / "glossac" / f"glossac_{g['utc'][:4]}{g['utc'][5:7]}.npz") for k, g in out.items()}


def lunar_point(g, e_deg, pa_deg):
    """A lunar point seen from the geocentre at (e, pa): its distance from the axis x, its position angle ψ, and
    its distance along the axis D, or None off the disc."""
    m = g["moon"]
    basis = lambda e, pa: np.array([np.cos(np.radians(e)), np.sin(np.radians(e)) * np.cos(np.radians(pa)),
                                    np.sin(np.radians(e)) * np.sin(np.radians(pa))])  # (axis, north, east)
    c = m["distance_km"] * basis(m["centre_e_deg"], m["centre_pa_deg"])
    u = basis(e_deg, pa_deg)
    b = u @ c
    disc = b * b - (c @ c - 1737.4**2)
    if disc < 0:
        return None
    t = b - np.sqrt(disc)
    return t * np.sin(np.radians(e_deg)), np.radians(pa_deg), t * np.cos(np.radians(e_deg))


# ---- particle size from the 525/1020 nm ratio -----------------------------------------------------------------------
def size_from_ratio():
    """r_eff from the 525/1020 nm extinction ratio, within 0.05–1.0 µm and on its monotonic branch.

    The ratio falls with size to a minimum (its Ångström exponent turns negative) and then rises again, so above the
    minimum one ratio has two sizes. The branch below the minimum is used; ratios beyond its ends take its end sizes.
    """
    r = np.geomspace(SIZE_EDGES[0], SIZE_EDGES[-1], 96)
    ratio = np.array([Dm.sulphate(x, 525.0)[0] / Dm.sulphate(x, 1020.0)[0] for x in r])
    stop = int(np.argmin(ratio)) + 1
    r, ratio = r[:stop], ratio[:stop]
    assert np.all(np.diff(ratio) < 0)
    f = lambda q: np.interp(-np.asarray(q, float), -ratio, r)
    f.branch = (float(r[0]), float(r[-1]), float(ratio[0]), float(ratio[-1]))
    return f


# ---- one sector's atmosphere -------------------------------------------------------------------------------------------
def column_on_grid(col):
    """A MERRA-2 column (top first): air and ozone number densities on limb.H, the ground's height, the tropopause.

    Below the lowest level the profiles go on to sea level (air at the lowest layer's slope, ozone at its value). No
    ray the model keeps goes below the ground; only the sunlight to a scattering point on the day side may, as in
    diffuse.py, whose solid Earth is the sea-level sphere.
    """
    h = col["H"][::-1] / 1e3  # km above sea level, bottom first
    T, pl = col["T"][::-1], col["PL"][::-1]
    n = pl / (K_B * T)
    o3 = col["O3"][::-1] * n * (M_AIR / M_O3)  # mass mixing ratio → m^-3
    # the ground: the lowest layer's mid-height less half its thickness (hydrostatic, from its edge pressure)
    surface = h[0] - R_DRY * T[0] / G0 * np.log((pl[0] + 0.5 * col["DELP"][-1]) / pl[0]) / 1e3
    lnn = np.log(n)
    s_lo = (lnn[1] - lnn[0]) / (h[1] - h[0])
    s_hi = (lnn[-1] - lnn[-2]) / (h[-1] - h[-2])
    ln_air = np.interp(L.H, h, lnn)
    ln_air = np.where(L.H < h[0], lnn[0] + s_lo * (L.H - h[0]), ln_air)  # down to the ground: the lowest slope
    ln_air = np.where(L.H > h[-1], lnn[-1] + s_hi * (L.H - h[-1]), ln_air)  # above the model's top: its top slope
    oz = np.interp(L.H, h, o3, right=0.0)
    return np.exp(ln_air), oz, float(surface), wmo_tropopause(h, T)


def wmo_tropopause(h, T):
    """WMO (1957): the lowest level, above 5 km, where the lapse rate falls to 2 K/km or less and the mean lapse rate
    from it to every level within 2 km above stays at 2 K/km or less. Between levels: linear."""
    lapse = -np.diff(T) / np.diff(h)
    mid = 0.5 * (h[1:] + h[:-1])
    for i in np.where((mid > 5.0) & (mid < 25.0))[0]:
        if lapse[i] > 2.0:
            continue
        # where between mid[i-1] and mid[i] the lapse rate crosses 2 K/km
        z = mid[i] if i == 0 or lapse[i - 1] <= 2.0 else float(np.interp(2.0, [lapse[i], lapse[i - 1]], [mid[i], mid[i - 1]]))
        tz = float(np.interp(z, h, T))
        above = (h > z) & (h <= z + 2.0)
        if np.all((tz - T[above]) / (h[above] - z) <= 2.0):
            return z
    return float("nan")


def strat_extinction(gl, lat, tropopause, size):
    """GloSSAC at a latitude: extinction at 525 nm per km on limb.H from the tropopause up, split over the size bins.

    The latitude: linear between the 5° bands' centres, the end bands beyond them. A height where one band has no
    value takes the other's. Between the tropopause and the lowest height with values, the lowest value; between
    values, linear; above the highest, none.
    """
    glat = gl["lat"]
    i = int(np.clip(np.searchsorted(glat, lat) - 1, 0, len(glat) - 2))
    f = float(np.clip((lat - glat[i]) / (glat[i + 1] - glat[i]), 0.0, 1.0))
    wl = list(gl["wavelength_nm"])

    def at(nm):
        a, b = gl["extinction"][i, :, wl.index(nm)], gl["extinction"][i + 1, :, wl.index(nm)]
        return np.where((a > 0) & (b > 0), a * (1 - f) + b * f, np.where(a > 0, a, np.where(b > 0, b, np.nan)))

    e525, e1020 = at(525.0), at(1020.0)
    ok = np.isfinite(e525) & np.isfinite(e1020)
    comp = np.zeros((len(SIZE_MID), len(L.H)))
    if not ok.any():
        return comp, {"aod525": 0.0, "lowest_km": None}
    alt, v525, ratio = gl["alt"][ok], e525[ok], e525[ok] / e1020[ok]
    on = (L.H >= tropopause) & (L.H <= alt[-1])
    ext = np.where(on, np.interp(L.H, alt, v525), 0.0)
    r = size(np.interp(L.H, alt, ratio))
    pos = np.interp(np.log(r), np.log(SIZE_MID), np.arange(len(SIZE_MID)))  # linear in log r between bin middles
    lo = np.minimum(np.floor(pos).astype(int), len(SIZE_MID) - 2)
    w = pos - lo
    cols = np.arange(len(L.H))
    comp[lo, cols] += ext * (1 - w)
    comp[lo + 1, cols] += ext * w
    return comp, {"aod525": float(np.trapezoid(ext, L.H)), "lowest_km": float(alt[0]),
                  "r_eff_um_at_20km": float(np.interp(20.0, L.H, r))}


def trop_shape(surface):
    """The renderer's boundary layer and free troposphere, from the ground up, for a vertical τ of 1 at 550 nm."""
    z = np.maximum(L.H - surface, 0.0)
    bl = np.where(L.H >= surface, np.exp(-z / CLEAR["aerosol_h_km"]), 0.0)
    ft = np.where((z >= 2) & (z <= 12), np.exp(-z / 8.0), 0.0)
    split = CLEAR["aerosol_bl"] / (CLEAR["aerosol_bl"] + CLEAR["aerosol_ft"])
    return split * bl / np.trapezoid(bl, L.H) + (1 - split) * ft / np.trapezoid(ft, L.H)


def limb_radius(pa, dec):
    """The WGS84 outline seen along a direction of declination dec, at position angle pa from its projected pole."""
    b = np.sqrt((WGS84_A * np.sin(dec)) ** 2 + (WGS84_B * np.cos(dec)) ** 2)
    return WGS84_A * b / np.sqrt((b * np.sin(pa)) ** 2 + (WGS84_A * np.cos(pa)) ** 2)


# ---- the wavelengths and their optics -----------------------------------------------------------------------------------
def optics_for(nm):
    """Cross-sections at the wavelengths nm (the renderer's bands, or narrow bands of ±NARROW_HALF_NM), and each size
    bin's sulphate optics: extinction over 525 nm, single-scattering albedo, phase function on diffuse.THETA."""
    nm = np.asarray(nm, float)
    if nm.shape == L.BANDS.shape and np.allclose(nm, L.BANDS):
        sr, so = st.RAYLEIGH_CROSS_SECTION, st.OZONE_CROSS_SECTION
    else:
        sr = st.rayleigh_cross_section(nm)
        so = np.array([ozone.band_mean(x - NARROW_HALF_NM, x + NARROW_HALF_NM) for x in nm])
    spec, alb, ph, s550 = [], [], [], []
    for r in SIZE_MID:
        e525 = Dm.sulphate(r, 525.0)[0]
        o = [Dm.sulphate(r, x) for x in nm]
        spec.append([q[0] / e525 for q in o])
        alb.append([q[1] / q[0] for q in o])
        ph.append([q[2] for q in o])
        s550.append(Dm.sulphate(r, 550.0)[0] / e525)
    return {"nm": nm, "sigma_r": np.asarray(sr), "sigma_o3": np.asarray(so), "strat": np.array(spec),
            "strat_albedo": np.array(alb), "strat_phase": np.array(ph), "strat_550": np.array(s550)}


# ---- all sectors at one moment ------------------------------------------------------------------------------------
class Moment:
    def __init__(self, label, optics, size):
        g, merra, glossac = moments()[label]
        self.label, self.g = label, g
        self.sun_km, self.dec = g["sun_km"], np.radians(g["axis_dec_deg"])
        col, gl = np.load(merra), np.load(glossac)
        ring = g["terminator"]
        assert len(ring) == SECTORS and np.allclose(col["pa_deg"], [p["pa_deg"] for p in ring])
        self.pa = np.radians(col["pa_deg"])
        self.radius = limb_radius(self.pa, self.dec)
        self.optics = optics
        self.atm, self.trop_tilt, self.info = [], [], []
        for s in range(SECTORS):
            n_air, oz, surface, trop = column_on_grid({v: col[v][s] for v in ("T", "PL", "H", "O3", "DELP")})
            lat = float(col["lat_deg"][s])
            trop_src = "MERRA-2"
            if not np.isfinite(trop):
                trop, trop_src = float(np.interp(lat, gl["lat"], gl["tropopause_km"])), "GloSSAC"
            strat, sinfo = strat_extinction(gl, lat, trop, size)
            strat550 = float(optics["strat_550"] @ np.trapezoid(strat, L.H, axis=1))
            total = float(col["aod550"][s])
            trop_aod = max(0.0, total - strat550)
            self.atm.append({"n_air": n_air, "ozone": oz, "trop550": trop_aod * trop_shape(surface), "strat": strat,
                             "surface_km": surface})
            self.trop_tilt.append((optics["nm"] / 550.0) ** -float(col["angstrom"][s]))
            self.info.append({"pa_deg": float(col["pa_deg"][s]), "lat_deg": lat, "lon_deg": float(col["lon_deg"][s]),
                              "surface_km": surface, "tropopause_km": trop, "tropopause_from": trop_src,
                              "ozone_du": float(np.trapezoid(np.where(L.H >= surface, oz, 0.0), L.H) * 1e3 / L.DOBSON),
                              "aod550_merra2": total, "aod550_strat": strat550, "aod550_trop": trop_aod,
                              "angstrom_trop": float(col["angstrom"][s]), "radius_km": float(self.radius[s]), **sinfo})

    @classmethod
    def uniform(cls, atm, optics, trop_tilt, sun_km=L.AU):
        """The same atmosphere in every sector and a spherical Earth of radius R: the witnesses' sky."""
        m = cls.__new__(cls)
        m.label, m.g, m.sun_km, m.optics = "uniform", None, sun_km, optics
        m.pa = np.radians(np.arange(SECTORS) * 5.0)
        m.radius = np.full(SECTORS, R)
        m.atm, m.trop_tilt = [atm] * SECTORS, [trop_tilt] * SECTORS
        return m

    def _cached(self, s, what, make):
        """Sectors that share one atmosphere (the witnesses') share its rays and tables."""
        cache = self.__dict__.setdefault("_cache", {})
        key = (what, id(self.atm[s]), id(self.trop_tilt[s]))
        if key not in cache:
            cache[key] = make()
        return cache[key]

    def sector_optics(self, s):
        o = self.optics
        return {"nm": o["nm"], "sigma_r": o["sigma_r"], "sigma_o3": o["sigma_o3"], "trop": self.trop_tilt[s],
                "strat": o["strat"]}

    # -- the direct light -------------------------------------------------------------------------------------------
    def direct(self, points, sectors=range(SECTORS)):
        """E / E_sun per wavelength at lunar points [(x, ψ, D)], from the given sectors (all of them by default):
        the rays through each sector's air, and the unbent rays above it up to 9000 km."""
        S = np.arcsin(L.SUN_RADIUS / self.sun_km)
        nw = len(self.optics["nm"])
        E = np.zeros((len(points), nw))
        self.direct_by_sector = np.zeros((len(points), SECTORS, nw))  # the same light, by the sector it came through
        for s in sectors:
            r = self._cached(s, "rays", lambda: L.rays(atm=self.atm[s], optics=self.sector_optics(s)))
            shift = self.radius[s] - R
            free = np.arange(R + 100.0, R + 9000.0, L.DP) + shift
            for i, (x, psi, D) in enumerate(points):
                RS, norm = D * S, np.pi * (S / (1 + D / self.sun_km)) ** 2 * (1 - L.U_LIMB / 3)
                e = np.full(nw, np.sum(free * L.DP * sector_arc(free * (1 + D / self.sun_km), x, self.pa[s] - psi, RS)) / (D * D * norm))
                for b in range(nw):
                    p = r["p"][b] + shift
                    q = p * (1 + D / self.sun_km) - D * r["delta"][b]
                    e[b] += np.sum(np.exp(-r["tau"][b]) * p * np.gradient(p) * sector_arc(q, x, self.pa[s] - psi, RS)) / (D * D * norm)
                E[i] += e
                self.direct_by_sector[i, s] = e
        return E

    # -- the scattered light ----------------------------------------------------------------------------------------
    def scattered(self, points, sectors=range(SECTORS), nt=Dm.NT, h0=Dm.H0):
        """E / E_sun per wavelength at lunar points [(x, ψ, D)]: one azimuth node per sector. The parts are kept in
        self.scattered_parts[point, sector, mechanism, wavelength], the mechanisms in MECHANISMS' order."""
        nw = len(self.optics["nm"])
        E = np.zeros((len(points), nw))
        self.scattered_parts = np.zeros((len(points), SECTORS, len(MECHANISMS), nw))
        k = L.refractivity(L.BANDS[Dm.B550])  # diffuse.py's ray geometry (542.5 nm) for every wavelength
        saved = Dm.D
        try:
            for s in sectors:
                def tables(a=self.atm[s], tilt=self.trop_tilt[s]):
                    comp = np.vstack([a["n_air"], a["ozone"], a["trop550"], a["strat"]])
                    P = Dm.paths(h0=h0[h0 >= a["surface_km"]], nt=nt, k=k, comp=comp)
                    src, kmat = make_source(Dm.sun_table(comp), self.optics, tilt)
                    keep = np.tensordot(kmat[:, np.argmax(self.optics["nm"])], P["out_cols"], 1) < 40.0
                    return P, src, keep

                P, src, keep = self._cached(s, "scatter", tables)
                shift = self.radius[s] - R
                for i, (x, psi, D) in enumerate(points):
                    # the sector's sphere is the mean one moved out by ΔR along its position angle
                    v = x * np.array([np.cos(psi), np.sin(psi)]) - shift * np.array([np.cos(self.pa[s]), np.sin(self.pa[s])])
                    Dm.D = D
                    part = node(P, np.hypot(*v), self.pa[s] - np.arctan2(v[1], v[0]), src, keep) * WIDTH
                    self.scattered_parts[i, s] = part
                    E[i] += part.sum(0)
        finally:
            Dm.D = saved
        return E


GL8 = np.polynomial.legendre.leggauss(8)
MECHANISMS = ("rayleigh", "trop", "strat")  # what scatters: the air, the tropospheric aerosol, the stratospheric


def sector_arc(q, x, centre, RS):
    """∫ L dφ over one sector's azimuths (width WIDTH, its centre at `centre` from the lunar point's own azimuth) for
    rays of signed impact q at the Moon, L(the Sun's centre) = 1. A ray with q < 0 has crossed the axis: it arrives
    from the azimuth opposite its sector."""
    aq = np.abs(q)
    with np.errstate(divide="ignore", invalid="ignore"):
        c = (aq * aq + x * x - RS * RS) / (2.0 * aq * max(x, 1e-9))
    half = np.arccos(np.clip(np.nan_to_num(c, nan=-2.0), -1.0, 1.0))  # the arc that sees the Sun: |φ| < half
    if x == 0:
        half = np.where(aq < RS, np.pi, 0.0)
    mid = centre + np.where(q < 0, np.pi, 0.0)
    mid = (mid + np.pi) % (2 * np.pi) - np.pi
    u = 0.5 * (GL8[0] + 1.0)
    t = 0.5 * (1.0 - np.cos(np.pi * u))  # nodes gathered at both ends, where the arc's edge may cut the sector
    wt = 0.25 * np.pi * np.sin(np.pi * u) * GL8[1]
    total = np.zeros_like(aq)
    for wrap in (-2 * np.pi, 0.0, 2 * np.pi):
        lo = np.maximum(mid + wrap - WIDTH / 2, -half)
        hi = np.minimum(mid + wrap + WIDTH / 2, half)
        span = np.maximum(hi - lo, 0.0)
        if not span.any():
            continue
        phi = lo[:, None] + span[:, None] * t[None, :]
        rho2 = np.clip((aq[:, None] ** 2 + x * x - 2 * aq[:, None] * x * np.cos(phi)) / (RS * RS), 0.0, 1.0)
        total += np.sum((1.0 - L.U_LIMB * (1.0 - np.sqrt(1.0 - rho2))) * wt[None, :], axis=1) * span
    return total


def make_source(g, optics, trop_tilt):
    """diffuse.make_source for one sector's components (air, ozone, troposphere, the stratosphere's size bins);
    the channels are wavelengths. Returns the source, by mechanism (MECHANISMS, node, wavelength), and the extinction
    matrix (component, wavelength)."""
    nk = len(optics["strat"])
    kmat = np.vstack([optics["sigma_r"] * 1e3, optics["sigma_o3"] * 1e3, trop_tilt, optics["strat"]])
    ptab = (optics["strat"] * optics["strat_albedo"])[:, :, None] * optics["strat_phase"]  # (bin, wavelength, θ)
    dth = Dm.THETA[1] - Dm.THETA[0]

    def source(rho, z, local, mu, out_cols):
        tau = (Dm.sun_columns(g, rho, z) + out_cols).T @ kmat
        th = np.degrees(np.arccos(np.clip(mu, -1, 1))) / dth
        i = np.minimum(th.astype(int), len(Dm.THETA) - 2)
        f = th - i
        j = np.empty((len(MECHANISMS),) + tau.shape)
        j[0] = kmat[0][None, :] * (local[0] * 0.75 * (1 + mu * mu))[:, None]
        j[1] = kmat[2][None, :] * (local[2] * Dm.TROP_ALBEDO * Dm.hg(mu, Dm.TROP_G))[:, None]
        j[2] = 0.0
        for k in range(nk):
            j[2] += local[3 + k][:, None] * (ptab[k][:, i] * (1 - f) + ptab[k][:, i + 1] * f).T
        return j / (4 * np.pi) * np.exp(-tau)[None]

    return source, kmat


def node(P, x, f, source, keep):
    """diffuse.scatter's integrand at one azimuth: the rays whose closest approach lies at azimuth f from the lunar
    point's (x > 0), by mechanism (MECHANISMS, wavelength). Without the azimuth's weight."""
    D = Dm.D
    M = np.hypot(x, D)
    dp = np.zeros_like(P["p"])
    dp[1:] += 0.5 * np.diff(P["p"])
    dp[:-1] += 0.5 * np.diff(P["p"])
    pa, pb, da, db, omega = Dm.placed(P, x)
    w = (P["ds"] * dp[:, None] * omega[:, None])[keep]
    pa, pb, da, db = pa[keep], pb[keep], da[keep], db[keep]
    # diffuse.scatter's plane parameter is the opposite azimuth: its closest approach lies along −ê
    c, s = np.cos(f + np.pi), np.sin(f + np.pi)
    sx = (pa * x + pb * c * D) / M
    sy = pb * s
    sz = (pa * D - pb * c * x) / M
    mu = (da * D - db * c * x) / M
    return (w[None, :, None] * source(np.hypot(sx, sy), sz, P["local"][:, keep], mu, P["out_cols"][:, keep])).sum(1)


# ---- witnesses (before any comparison) --------------------------------------------------------------------------------
def witnesses(size, quick=False):
    out = {}
    # the ellipse: its two axes, and a circle seen along the pole
    out["limb_radius_km"] = {"pa0_dec0": float(limb_radius(0.0, 0.0)), "pa90_dec0": float(limb_radius(np.pi / 2, 0.0)),
                             "pa0_dec90": float(limb_radius(0.0, np.pi / 2))}
    out["size_branch"] = dict(zip(("r_min_um", "r_max_um", "ratio_at_min", "ratio_at_max"), size.branch))
    # the azimuth of the closest approach that node() puts at f, from diffuse.placed's frame
    P = Dm.paths(h0=np.array([10.0, 30.0]), nt=40)
    keep = np.zeros(P["ds"].shape, bool)
    keep[:, 39] = True  # the closest approaches (the outgoing half's first node)
    seen = []
    for f in (0.3, 2.0, -2.5):
        pos = []
        node(P, 3000.0, f, lambda rho, z, local, mu, oc, pos=pos: (pos.append(rho), np.ones((len(rho), 1)))[1], keep)
        # recompute the positions as node() does, to read their azimuth
        M = np.hypot(3000.0, Dm.D)
        pa_, pb_, _, _, _ = Dm.placed(P, 3000.0)
        c, s = np.cos(f + np.pi), np.sin(f + np.pi)
        sx = (pa_[keep] * 3000.0 + pb_[keep] * c * Dm.D) / M
        sy = pb_[keep] * s
        seen.append([float(np.angle(np.exp(1j * (np.arctan2(sy, sx) - f))).max())])
    out["closest_approach_azimuth_minus_f_rad"] = seen
    # a uniform sky (the renderer's clear sky, one stratospheric size) in all 72 sectors against limb.py and diffuse.py
    r_eff, tau_s = 0.2, 0.006
    spectrum, albedo, phase = Dm.aerosol(r_eff)
    atm = L.clear_atmosphere(tau_s)
    e525_over_550 = Dm.sulphate(r_eff, 525.0)[0] / Dm.sulphate(r_eff, 550.0)[0]
    atm["strat"] = atm["strat"] * e525_over_550  # per km at 525 nm, as GloSSAC's
    opt = {"nm": L.BANDS, "sigma_r": st.RAYLEIGH_CROSS_SECTION, "sigma_o3": st.OZONE_CROSS_SECTION,
           "strat": (spectrum / e525_over_550)[None, :],  # over 525 nm
           "strat_albedo": albedo[None, :], "strat_phase": phase[None, :, :]}
    m = Moment.uniform(atm, opt, Dm.TILT)
    xs = [0.0, 2280.0, 4000.0, 4800.0]
    pts = [(x, np.radians(37.0), L.D) for x in xs]
    E = m.direct(pts)
    L.X = np.array(xs)
    ref, _ = L.run(tau_s, spectrum)
    out["uniform_direct_over_limb"] = {"x_km": xs, "bands_417_542_667_867": [[float(E[i, b] / ref[b, i]) for b in (1, 6, 10, 15)]
                                                                             for i in range(len(xs))]}
    if quick:
        return out
    Es = m.scattered(pts)
    g = Dm.sun_table()
    P = Dm.paths()
    keep = np.tensordot(np.array([Dm.SIGMA_R[Dm.RED], Dm.SIGMA_O3[Dm.RED], Dm.TILT[Dm.RED], 0.0]), P["out_cols"], 1) < 40.0
    refs = Dm.scatter(P, xs, Dm.NPHI, Dm.make_source(g, [(tau_s, spectrum, albedo, phase)]), keep)
    out["uniform_scattered_over_diffuse"] = {"x_km": xs, "bands_417_542_667_867": [[float(Es[i, b] / refs[i, b]) for b in (1, 6, 10, 15)]
                                                                                   for i in range(len(xs))]}
    return out


# ---- the predictions ---------------------------------------------------------------------------------------------------
NARROW_NM = [503.0, 677.0, 867.0]  # 2011: Ugolnikov, Maslov & Korotkiy's bands


def moment_of(label):
    """The moment a point set belongs to."""
    return "2008-08-16 penumbra" if label == "2008-08-16 penumbra north" else label


def points_for(label):
    """The lunar points PREREGISTRATION.md names for a moment: [(name, e_deg, pa_deg)], seen from the geocentre."""
    g = moments()[moment_of(label)][0]
    if label.startswith("2011-06-15"):
        pa = GEOMETRY[f"2011-06-15 {label.split()[1]}"]["pa_deg"]
        frames = {"equatorial": pa, "ecliptic": (g["ecliptic_north_pa_deg"] + pa) % 360}
        return [(f"{frame} {e:.2f}", float(e), float(p)) for frame, p in frames.items()
                for e in np.round(np.arange(0.0, 0.8001, 0.01), 2)]
    if label == "2008-08-16 umbra":
        return [(f"pa {q['pa_deg_2136']}", 0.34, float(q["pa_deg_2136"])) for q in GEOMETRY["2008-08-16"]["points_e_034"]]
    if label == "2008-08-16 penumbra":
        return [(f"pa {q['pa_deg_2136']}", q["at_2211"]["e_deg"], q["at_2211"]["pa_deg"])
                for q in GEOMETRY["2008-08-16"]["points_e_034"] if q["at_2211"]]
    if label == "2008-08-16 penumbra north":  # the penumbra region as amended after the first comparison
        return [(f"pa {q['pa_deg_2136']}", q["north_mirror_at_2211"]["e_deg"], q["north_mirror_at_2211"]["pa_deg"])
                for q in GEOMETRY["2008-08-16"]["points_e_034"] if q["north_mirror_at_2211"]]
    t = GEOMETRY["2019-01-21"]["tycho"]
    return [("Tycho", t["e_deg"], t["pa_deg"])]


def predict(label, size, sectors=range(SECTORS), ozone_scale=1.0, parts=False):
    """The predictions at a moment's points. label may name a point set of a moment ("2008-08-16 penumbra north").
    ozone_scale multiplies every sector's ozone: a diagnostic ablation, never a model setting."""
    t0 = time.time()
    moment = moment_of(label)
    g = moments()[moment][0]
    optics = optics_for(NARROW_NM if label.startswith("2011") else L.BANDS)
    m = Moment(moment, optics, size)
    for a in m.atm:
        a["ozone"] = a["ozone"] * ozone_scale
    pts, kept = [], []
    for name, e, pa in points_for(label):
        p = lunar_point(g, e, pa)
        if p is not None:
            pts.append(p)
            kept.append((name, e, pa))
    Ed = m.direct(pts, sectors)
    Es = m.scattered(pts, sectors)
    by_sector = {"direct": m.direct_by_sector, **{k: m.scattered_parts[:, :, n] for n, k in enumerate(MECHANISMS)}}
    return {"label": label, "utc": g["utc"], "nm": optics["nm"].tolist(), "ozone_scale": ozone_scale,
            "size_branch": dict(zip(("r_min_um", "r_max_um", "ratio_at_min", "ratio_at_max"), size.branch)),
            "sectors": m.info,
            "points": [{"name": n, "e_deg": e, "pa_deg": pa, "x_km": float(x), "pa_rad": float(psi), "D_km": float(D),
                        "direct": Ed[i].tolist(), "scattered": Es[i].tolist(),
                        **({"by_sector": {k: v[i].tolist() for k, v in by_sector.items()}} if parts else {})}
                       for i, ((n, e, pa), (x, psi, D)) in enumerate(zip(kept, pts))],
            "seconds": time.time() - t0}


if __name__ == "__main__":
    t0 = time.time()
    size = size_from_ratio()
    if sys.argv[1:2] == ["witness"]:
        w = witnesses(size, quick="quick" in sys.argv)
        w["seconds"] = time.time() - t0
        (L.OUT / "realsky_witness.json").write_text(json.dumps(w, indent=1) + "\n", newline="\n")
        print(json.dumps(w, indent=1))
    else:
        out = HERE / "out" / "realsky"
        out.mkdir(parents=True, exist_ok=True)
        args = sys.argv[1:]
        scale, parts = 1.0, False
        while args[:1] in (["--ozone"], ["--parts"]):
            if args[0] == "--parts":
                parts, args = True, args[1:]
            else:
                scale, args = float(args[1]), args[2:]
        for label in args or list(moments()):
            res = predict(label, size, ozone_scale=scale, parts=parts)
            name = (label.replace("-", "_").replace(" ", "_") + ("" if scale == 1.0 else f"_o3x{scale:g}")
                    + ("_parts" if parts else ""))
            (out / (name + ".json")).write_text(json.dumps(res, indent=1) + "\n", newline="\n")
            print(label, f"ozone x{scale:g}", f"{res['seconds']:.0f} s", flush=True)
