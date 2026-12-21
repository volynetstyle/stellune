"""Sunlight scattered into the umbra by the air at the terminator: the diffuse part of eclipse.limb.

limb.py carries only the direct light, refracted and dimmed. García Muñoz et al. (2011, GRL 38, L14805;
arXiv:1106.3050) found that the umbra's spectrum of 2008 Aug 16 is flat to a factor of 2 below 600 nm, where a
direct-only model falls by 2–3 orders of magnitude, and that sunlight scattered by the limb's air supplies it. This
adds single scattering by molecules and aerosol to the same atmosphere:

    E_dif(x) / E_sun = ∫∫ dΩ ∫ ds  j(s) T_sun(s) T_out(s),    j = [β_R P_R(Θ) + β_a P_a(Θ)] / 4π

over the rays that reach the point x of the Moon (traced back exactly through the refracting air, Bouguer's
invariant n r sin ψ = p, so that dΩ = p dp dφ / (|M|² cos ε)), with Θ the angle between the sunlight and the ray at
the scattering point, T_sun along a straight solar ray, T_out along the ray to the Moon. Θ is about 1°: forward
scattering, so the aerosol's phase function comes from Mie theory (lognormal sulphate spheres), not a guessed g.

Left out (stated, not hidden): multiple scattering, the refraction of the solar ray to the scattering point, the
solar disc's size for the scattered light (a point Sun), clouds, and the refraction's dispersion for the diffuse
light (the 542.5 nm ray geometry serves every band).

Run:  lab/.venv/Scripts/python -I lab/eclipse-limb/diffuse.py      (writes lab/eclipse-limb/out/diffuse.*)
"""
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import limb as L  # noqa: E402

R, D, st, BANDS, NB = L.R, L.D, L.st, L.BANDS, L.NB
B550 = 7  # 542.5 nm
RED = NB - 1

# ---- Mie scattering by spheres (Bohren & Huffman 1983, BHMIE) -------------------------------------------------


def mie(m, xs, mu):
    """Q_ext, Q_sca and |S1|² + |S2|² at the cosines mu, for the size parameters xs."""
    xs = np.atleast_1d(np.asarray(xs, float))
    mu = np.atleast_1d(np.asarray(mu, float))
    nstop = (xs + 4.0 * np.cbrt(xs) + 2.0).astype(int)
    nmax = int(nstop.max())
    mx = m * xs
    nst = int(max(nmax, np.abs(mx).max())) + 16
    dn = np.zeros((nst + 1, len(xs)), complex)
    for n in range(nst, 0, -1):
        dn[n - 1] = n / mx - 1.0 / (dn[n] + n / mx)
    psi0, psi1 = np.cos(xs), np.sin(xs)
    chi0, chi1 = -np.sin(xs), np.cos(xs)
    xi1 = psi1 - 1j * chi1
    pi0, pi1 = np.zeros_like(mu), np.ones_like(mu)
    s1 = np.zeros((len(xs), len(mu)), complex)
    s2 = np.zeros((len(xs), len(mu)), complex)
    qext, qsca = np.zeros(len(xs)), np.zeros(len(xs))
    for n in range(1, nmax + 1):
        psi = (2 * n - 1) / xs * psi1 - psi0
        chi = (2 * n - 1) / xs * chi1 - chi0
        xi = psi - 1j * chi
        da = dn[n] / m + n / xs
        db = m * dn[n] + n / xs
        live = n <= nstop  # past nstop the upward recurrence is unstable and the terms are negligible
        a = np.where(live, (da * psi - psi1) / (da * xi - xi1), 0.0)
        b = np.where(live, (db * psi - psi1) / (db * xi - xi1), 0.0)
        qext += (2 * n + 1) * (a + b).real
        qsca += (2 * n + 1) * (np.abs(a) ** 2 + np.abs(b) ** 2)
        tau = n * mu * pi1 - (n + 1) * pi0
        f = (2 * n + 1) / (n * (n + 1))
        s1 += f * (a[:, None] * pi1 + b[:, None] * tau)
        s2 += f * (a[:, None] * tau + b[:, None] * pi1)
        pi0, pi1 = pi1, ((2 * n + 1) * mu * pi1 - (n + 1) * pi0) / n
        psi0, psi1, chi0, chi1 = psi1, psi, chi1, chi
        xi1 = psi1 - 1j * chi1
    return qext * 2 / xs**2, qsca * 2 / xs**2, np.abs(s1) ** 2 + np.abs(s2) ** 2


SULPHATE = 1.43  # 75 % H2SO4 at stratospheric temperatures, visible; absorption negligible
SIGMA_G = 1.6  # lognormal width, typical of stratospheric sulphate (Deshler et al. 2003)
THETA = np.linspace(0.0, 8.0, 801)  # deg, the scattering angles this geometry needs (≈ 0–3°)


def sulphate(r_eff_um, nm, theta_deg=THETA, nr=160):
    """Lognormal sulphate: extinction cross-section per particle (µm²) and the phase function (∫P dΩ/4π = 1)."""
    s = np.log(SIGMA_G)
    rg = r_eff_um / np.exp(2.5 * s * s)
    lnr = np.linspace(np.log(rg) - 4 * s, np.log(rg) + 4 * s, nr)
    r = np.exp(lnr)
    w = np.exp(-0.5 * ((lnr - np.log(rg)) / s) ** 2)
    w /= w.sum()
    k = 2 * np.pi / (nm * 1e-3)  # µm^-1
    qe, qs, ss = mie(SULPHATE, k * r, np.cos(np.radians(theta_deg)))
    area = np.pi * r * r
    c_ext, c_sca = (w * qe * area).sum(), (w * qs * area).sum()
    dsig = (w[:, None] * ss).sum(0) / (2 * k * k)  # dC/dΩ
    return c_ext, c_sca, 4 * np.pi * dsig / c_sca


# ---- the air and the sunlight's column to any point ----------------------------------------------------------
TROP_G, TROP_ALBEDO = 0.7, 0.95  # tropospheric aerosol, Henyey–Greenstein: it is mostly hidden behind the clouds' height
SIGMA_R = st.RAYLEIGH_CROSS_SECTION * 1e3  # per (m^-3 km)
SIGMA_O3 = st.OZONE_CROSS_SECTION * 1e3
TILT = (BANDS / 550.0) ** -st.CLEAR_SKY["angstrom"]
TROP550, STRAT1, OZONE = L.layers(1.0)  # STRAT1: the stratospheric layer's shape for a vertical τ of 1 at 550 nm
COMPONENTS = np.stack([L.N_AIR, OZONE, TROP550, STRAT1])  # air m^-3, ozone m^-3, per km, per km


def profile(r, comp=COMPONENTS):
    """The components at radii r (above 120 km nothing): air and ozone in m^-3, then aerosol extinction per km."""
    h = r - R
    out = np.stack([np.interp(h, L.H, c) for c in comp])
    out[:, (h > L.H[-1]) | (h < 0)] = 0.0
    return out


RHO = R + np.arange(-320.0, 125.01, 0.25)
W = np.concatenate([np.arange(0.0, 600.0, 1.0), np.arange(600.0, 2604.0, 4.0)])


def sun_table(comp=COMPONENTS):
    """G_k(ρ, w) = ∫_w^∞ f_k(√(ρ² + w'²)) dw': each component's column along a straight solar ray past w."""
    nc = len(comp)
    g = np.empty((nc, len(RHO), len(W)), np.float32)
    for i in range(0, len(RHO), 200):
        rr = np.hypot(RHO[i:i + 200, None], W[None, :])
        f = profile(rr.ravel(), comp).reshape(nc, *rr.shape)
        seg = 0.5 * (f[..., 1:] + f[..., :-1]) * np.diff(W)
        g[:, i:i + 200, :] = np.concatenate([np.cumsum(seg[..., ::-1], -1)[..., ::-1], np.zeros((nc, rr.shape[0], 1))], -1)
    return g


def sun_columns(g, rho, z):
    """Columns from the Sun to the points (ρ, z), z along the sunlight; inf where the solid Earth is in the way."""
    i = np.clip((rho - RHO[0]) / 0.25, 0, len(RHO) - 1.001)
    i0 = i.astype(int)
    fi = i - i0

    def at(w):
        j = np.clip(np.searchsorted(W, w) - 1, 0, len(W) - 2)
        fj = np.clip((w - W[j]) / (W[j + 1] - W[j]), 0.0, 1.0)
        return ((g[:, i0, j] * (1 - fj) + g[:, i0, j + 1] * fj) * (1 - fi)
                + (g[:, i0 + 1, j] * (1 - fj) + g[:, i0 + 1, j + 1] * fj) * fi)

    day = z <= 0
    col = np.where(day, at(np.abs(z)), 2 * at(np.zeros_like(z)) - at(np.abs(z)))
    col[:, (~day) & (rho < R)] = 1e30  # not inf: inf × a zero cross-section would be NaN
    return col


# ---- the rays that reach the Moon, traced back past the limb -----------------------------------------------------
H0 = np.arange(0.0, 80.01, 0.5)  # closest approach, km
NT = 300  # nodes along each half of a ray


def paths(h0=H0, nt=NT, k=None, comp=COMPONENTS):
    """Each ray by its closest approach, in its own plane: n̂ toward the closest approach, t̂ along the light there.

    Exact for a spherical atmosphere: dθ/dr = p / (r √(n²r² − p²)), sin ψ = p / (n r) (ψ from the radial).
    """
    k = L.refractivity(BANDS[B550]) if k is None else k
    t = np.linspace(0.0, np.sqrt(125.0), nt)
    r0 = (R + h0)[:, None]
    r = r0 + t[None, :] ** 2
    n = 1 + k * np.interp(np.minimum(r - R, L.H[-1]), L.H, comp[0]) / L.N_STD
    p = n[:, :1] * r0
    root = np.sqrt(np.maximum(n * n * r * r - p * p, 0.0))
    with np.errstate(divide="ignore", invalid="ignore"):
        dsdt = n * r / root * 2 * t
        dthdt = p / (r * root) * 2 * t
    for a in (dsdt, dthdt):  # the 0/0 at the closest approach: the limit, from the next two nodes
        a[:, 0] = 2 * a[:, 1] - a[:, 2]
    cum = lambda y: np.concatenate([np.zeros((y.shape[0], 1)), np.cumsum(0.5 * (y[:, 1:] + y[:, :-1]) * np.diff(t), 1)], 1)
    theta = cum(dthdt)
    psi = np.arcsin(np.clip(p / (n * r), -1, 1))
    turn = theta + psi  # the direction's angle from n̂
    f = profile(r.ravel(), comp).reshape(len(comp), *r.shape)
    col = np.stack([cum(fk * dsdt) for fk in f])  # from the closest approach out to t
    side = col[:, :, -1:]
    tw = np.full(nt, t[1] - t[0])
    tw[0] = tw[-1] = 0.5 * (t[1] - t[0])
    ds = dsdt * tw
    # nodes: the incoming half (t from the far end to t[1]), then the outgoing half (t[0] to the far end)
    inc, out = (slice(None), slice(nt - 1, 0, -1)), (slice(None), slice(None))
    j = lambda a_in, a_out: np.concatenate([a_in, a_out], -1)
    ds_out = ds.copy()
    ds_out[:, 0] *= 2  # the closest approach carries both halves' weight
    return {
        "p": p[:, 0],
        "r": j(r[inc], r[out]),
        "pos": (j((r * np.cos(theta))[inc], (r * np.cos(theta))[out]), j((-r * np.sin(theta))[inc], (r * np.sin(theta))[out])),
        "dir": (j(-np.cos(turn)[inc], np.cos(turn)[out]), j(np.sin(turn)[inc], np.sin(turn)[out])),
        "ds": j(ds[inc], ds_out[out]),
        "out_cols": j((side + col)[(slice(None),) + inc], (side - col)[(slice(None),) + out]),
        "local": j(f[(slice(None),) + inc], f[(slice(None),) + out]),
        "end": (r[:, -1] * np.cos(theta[:, -1]), r[:, -1] * np.sin(theta[:, -1]), np.cos(turn[:, -1]), np.sin(turn[:, -1])),
        "bending": 2 * turn[:, -1] - np.pi,
    }


def placed(P, x):
    """Rotate each ray's plane so that its far end passes through the Moon's point M = (x, 0, D).

    Returns, per node, the components along M̂ and along the plane's in-plane normal ê (position and direction),
    and the solid angle per unit of p and φ.
    """
    M = np.hypot(x, D)
    sn, st_, dn, dt = P["end"]
    sd = sn * dn + st_ * dt
    lam = -sd + np.sqrt(sd * sd - (sn * sn + st_ * st_) + M * M)
    un, ut = (sn + lam * dn) / M, (st_ + lam * dt) / M  # M̂ in the plane's (n̂, t̂)
    a, b = P["pos"]
    da, db = P["dir"]
    along = lambda u, v: u * un[:, None] + v * ut[:, None]
    across = lambda u, v: v * un[:, None] - u * ut[:, None]
    p = P["p"]
    cos_eps = np.sqrt(1 - (p / M) ** 2)
    return along(a, b), across(a, b), along(da, db), across(da, db), p / (M * M * cos_eps)


def scatter(P, xs, nphi, source, keep=None):
    """∫∫ dΩ ∫ ds source(...) at each x; source(cols_sun, local, mu, out_cols) → (N, channels)."""
    dp = np.zeros_like(P["p"])  # trapezoid weights in p (np.gradient would give the two ends a full step)
    dp[1:] += 0.5 * np.diff(P["p"])
    dp[:-1] += 0.5 * np.diff(P["p"])
    w_node = P["ds"] * dp[:, None]
    keep = np.ones(P["ds"].shape, bool) if keep is None else keep
    phi = (np.arange(nphi) + 0.5) * np.pi / nphi  # midpoints over [0, π]; the other half mirrors it
    result = []
    for x in xs:
        M = np.hypot(x, D)
        pa, pb, da, db, omega = placed(P, x)
        sel = keep
        pa, pb, da, db = pa[sel], pb[sel], da[sel], db[sel]
        w = (w_node * omega[:, None])[sel] * 2 * np.pi / nphi
        local, out_cols = P["local"][:, sel], P["out_cols"][:, sel]
        acc = 0.0
        for f in phi:
            c, s = np.cos(f), np.sin(f)
            sx = (pa * x + pb * c * D) / M
            sy = pb * s
            sz = (pa * D - pb * c * x) / M
            mu = (da * D - db * c * x) / M
            acc = acc + (w[:, None] * source(np.hypot(sx, sy), sz, local, mu, out_cols)).sum(0)
        result.append(acc)
    return np.array(result)


# ---- the aerosol cases ---------------------------------------------------------------------------------------------
# Vertical τ at 550 nm of the stratospheric layer, and its particles' effective radius. Not yet any eclipse's real
# state: the same three as limb.py, with sizes typical of background and volcanic sulphate.
CASES = [("clear, stratosphere 0.006 (CLEAR_SKY), r_eff 0.2 µm", 0.006, 0.2),
         ("stratosphere 0.03, r_eff 0.3 µm", 0.03, 0.3),
         ("stratosphere 0.1 (volcanic), r_eff 0.45 µm", 0.1, 0.45)]
X_D = np.unique(np.concatenate([np.arange(0.0, 4801.0, 200.0), [2280.0]]))  # 2280 km: 0.34° from the axis
NPHI = 16  # converged: 12, 24 and 48 agree to 5 digits (the limb's light varies slowly with azimuth)


def aerosol(r_eff):
    opt = [sulphate(r_eff, nm) for nm in BANDS]
    ext550 = sulphate(r_eff, 550.0)[0]
    spectrum = np.array([o[0] for o in opt]) / ext550  # extinction per band over 550 nm
    albedo = np.array([o[1] / o[0] for o in opt])
    phase = np.array([o[2] for o in opt])
    return spectrum, albedo, phase


def hg(mu, g):
    return (1 - g * g) / (1 + g * g - 2 * g * mu) ** 1.5


def make_source(g, cases):
    """The source for all cases at once: channels are case-major, band-minor."""
    nc = len(cases)
    kmat = np.zeros((4, nc * NB))
    for c, (tau_s, spectrum, _, _) in enumerate(cases):
        kmat[0, c * NB:(c + 1) * NB] = SIGMA_R
        kmat[1, c * NB:(c + 1) * NB] = SIGMA_O3
        kmat[2, c * NB:(c + 1) * NB] = TILT
        kmat[3, c * NB:(c + 1) * NB] = tau_s * spectrum
    ptab = np.concatenate([tau_s * (spectrum * albedo)[:, None] * phase for tau_s, spectrum, albedo, phase in cases])
    dth = THETA[1] - THETA[0]

    def source(rho, z, local, mu, out_cols):
        cols = sun_columns(g, rho, z) + out_cols
        tau = cols.T @ kmat
        th = np.degrees(np.arccos(np.clip(mu, -1, 1))) / dth
        i = np.minimum(th.astype(int), len(THETA) - 2)
        f = th - i
        pa = ptab[:, i] * (1 - f) + ptab[:, i + 1] * f  # (channels, N)
        ray = np.tile(SIGMA_R, nc)[None, :] * (local[0] * 0.75 * (1 + mu * mu))[:, None]
        trop = np.tile(TILT, nc)[None, :] * (local[2] * TROP_ALBEDO * hg(mu, TROP_G))[:, None]
        j = (ray + trop + local[3][:, None] * pa.T) / (4 * np.pi)
        return j * np.exp(-tau)

    return source


# ---- witnesses ---------------------------------------------------------------------------------------------------


def witnesses(g):
    out = {}
    # Mie: the Rayleigh limit, the extinction paradox, and the phase function's normalisation over the sphere
    x = 0.01
    qe, qs, _ = mie(SULPHATE, [x], [1.0])
    kk = abs((SULPHATE**2 - 1) / (SULPHATE**2 + 2)) ** 2
    qe_big, _, _ = mie(SULPHATE, [2000.0], [1.0])
    th = np.linspace(0, 180, 3601)
    _, cs, ph = sulphate(0.45, 550.0, th)
    norm = 0.5 * np.trapezoid(ph * np.sin(np.radians(th)), np.radians(th))
    out["mie"] = {"rayleigh_limit_qsca_over_theory": float(qs[0] / (8 / 3 * x**4 * kk)),
                  "qext_at_x_2000": float(qe_big[0]), "phase_norm_r045_550": float(norm),
                  "phase_at_1deg_r02_r045_550": [float(np.interp(1.0, THETA, sulphate(r, 550.0)[2])) for r in (0.2, 0.45)]}
    # The sun's column table against direct quadrature
    rows = []
    for rho, z in [(R + 20.0, -300.0), (R + 15.0, 200.0), (R - 5.0, -400.0), (R + 40.0, 0.0)]:
        zz = np.linspace(-3000.0, z, 400001)
        exact = np.trapezoid(profile(np.hypot(rho, zz))[0], zz)
        rows.append(float(sun_columns(g, np.array([rho]), np.array([z]))[0, 0] / exact))
    out["sun_table_air_over_quadrature"] = rows
    # The traced rays bend as limb.py's do
    P = paths(h0=np.array([0.0, 10.0, 20.0]))
    lr = L.rays()
    out["bending_over_limb"] = [float(P["bending"][i] / np.interp(h, L.H0, lr["delta"][B550])) for i, h in enumerate((0, 10, 20))]
    # A thin isotropic shell, no air, no Earth in the way: ∫dΩ∫ds β/4π = β (4π/3)[(a²−R²)^{3/2} − (a²−b²)^{3/2}] / 4π|M|²
    P0 = paths(k=0.0)
    beta, a = 1e-3, R + 100.0

    def shell(rho, z, local, mu, out_cols):
        return (beta / (4 * np.pi)) * np.ones((len(mu), 1))

    keep = P0["r"] <= a
    got = scatter(P0, [0.0, 3000.0], 24, shell, keep)[:, 0]
    b = R + H0[-1]
    expect = beta * (4 * np.pi / 3) * ((a * a - R * R) ** 1.5 - (a * a - b * b) ** 1.5) / (4 * np.pi * (np.hypot([0.0, 3000.0], D)) ** 2)
    out["shell_over_analytic"] = [float(v) for v in got / expect]
    return out


def main(xs=X_D, nphi=NPHI, nt=NT, h0=H0, write=True):
    t0 = time.time()
    g = sun_table()
    res = {"witnesses": witnesses(g) if write else None, "x_km": xs.tolist(), "bands_nm": BANDS.tolist(), "cases": {}}
    P = paths(h0=h0, nt=nt)
    cases = []
    for name, tau_s, r_eff in CASES:
        spectrum, albedo, phase = aerosol(r_eff)
        cases.append((tau_s, spectrum, albedo, phase))
    # Nodes whose light cannot leave: the out column alone dims the reddest band below e^-40
    tau_red = np.tensordot(np.array([SIGMA_R[RED], SIGMA_O3[RED], TILT[RED], 0.0]), P["out_cols"], 1)
    keep = tau_red < 40.0
    dif = scatter(P, xs, nphi, make_source(g, cases), keep).reshape(len(xs), len(CASES), NB)
    L.X = np.asarray(xs, float)
    for c, (name, tau_s, r_eff) in enumerate(CASES):
        spectrum = cases[c][1]
        E, _ = L.run(tau_s, spectrum)  # (NB, x)
        Ed = dif[:, c, :].T
        ydir, ydif = L.luminous(E), L.luminous(Ed)
        res["cases"][name] = {
            "strat_tau_550": tau_s, "r_eff_um": r_eff,
            "angstrom_strat_440_675": float(-np.log(np.interp(675, BANDS, spectrum) / np.interp(440, BANDS, spectrum)) / np.log(675 / 440)),
            "direct": E.tolist(), "diffuse": Ed.tolist(),
            "delta_mag_Y_direct": (-2.5 * np.log10(ydir)).tolist(),
            "delta_mag_Y_total": (-2.5 * np.log10(ydir + ydif)).tolist(),
            "diffuse_share_Y": (ydif / (ydir + ydif)).tolist(),
        }
    res["seconds"] = time.time() - t0
    if write:
        (L.OUT / "diffuse.json").write_text(json.dumps(res, indent=1), newline="\n")
        plot(res)
    return res


def plot(res):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    x = np.array(res["x_km"])
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(12, 4.8))
    colours = ["#2a6fdb", "#7a5cc4", "#d1495b"]
    for (name, c), col in zip(res["cases"].items(), colours):
        E, Ed = np.array(c["direct"]), np.array(c["diffuse"])
        for b, ls in ((1, ":"), (B550, "-")):
            a1.semilogy(x, E[b], color=col, ls=ls, lw=1.2)
            a1.semilogy(x, Ed[b], color=col, ls=ls, lw=2.4, alpha=0.45)
        i = int(np.argmin(np.abs(x - 2280.0)))
        a2.semilogy(BANDS, E[:, i] + Ed[:, i], color=col, lw=2, label=name)
        a2.semilogy(BANDS, E[:, i], color=col, lw=1, ls="--")
    a1.axvline(4599.7, color="0.6", ls=":", lw=1)
    a1.set_xlabel("distance from the shadow's axis at the Moon (km)")
    a1.set_ylabel("E / E_sun")
    a1.set_title("thin: direct; thick: scattered.  solid 542.5 nm, dotted 417.5 nm", fontsize=9)
    a1.set_ylim(1e-9, 1e-1)
    a2.set_xlabel("wavelength (nm)")
    a2.set_ylabel("E / E_sun at 2280 km (0.34°)")
    a2.set_title("solid: direct + scattered; dashed: direct only", fontsize=9)
    a2.legend(fontsize=7, frameon=False)
    fig.tight_layout()
    fig.savefig(L.OUT / "diffuse.png", dpi=130)


if __name__ == "__main__":
    main()
