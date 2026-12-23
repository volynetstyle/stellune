"""Which map and which law replace moon.jpg (PREREGISTRATION.md).

    python -I lab/moon-surface/epic.py fetch      the ten EPIC files to data/epic, reduced to inputs/epic/<date>.npz
    python -I lab/moon-surface/epic.py synthetic  the script against images it made itself
    python -I lab/moon-surface/epic.py            out/epic.json
"""
import json
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy import ndimage

HERE = Path(__file__).resolve().parent
LAB = HERE.parent
sys.path.insert(0, str(LAB / "moon-spatial-colour"))
import spatial as sp  # noqa: E402

DATA, INPUTS, OUT = HERE / "data" / "epic", HERE / "inputs" / "epic", HERE / "out"
FILES = ["20150701150950", "20160421123254", "20170113150350", "20200309160350", "20210127150350", "20220116010350",
         "20230106093350", "20240126060350", "20250114083350", "20260105010350"]
URL = "https://data.asdc.earthdata.nasa.gov/asdc-prod-protected/DSCOVR/DSCOVR_EPIC_L1A_LUNAR_V1/{}.{}/epic_1a_lunar_{}_V1.h5"
BANDS = (443, 551, 680)
GATE_RMS, GATE_P95, FLOOR = 0.05, 0.10, 0.025
LAWS = ("M0", "M1", "M2", "M3", "M4")
YBAR = sp.CMF[:, 1] * sp.SOLAR


def weights(nm):
    k = (sp.interp_basis(np.array(nm, float)) * YBAR[:, None]).sum(axis=0)
    return k / k.sum()


# --- EPIC -----------------------------------------------------------------------------------------------------------
class NoTokenAbroad(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, *a):
        new = super().redirect_request(req, *a)
        if new and "earthdata.nasa.gov" not in new.host:
            new.headers.pop("Authorization", None)
        return new


def fetch(env):
    import h5py
    lines = Path(env).read_text(encoding="utf-8").splitlines()
    token = [v.split("=", 1)[1].strip().strip("\"'") for v in lines if v.strip().startswith("CMR")][0]
    DATA.mkdir(parents=True, exist_ok=True)
    INPUTS.mkdir(parents=True, exist_ok=True)

    def one(stamp):
        small = INPUTS / f"{stamp}.npz"
        if small.exists():
            return f"{stamp} there already"
        big = DATA / f"{stamp}.h5"
        if not big.exists():
            q = urllib.request.Request(URL.format(stamp[:4], stamp[4:6], stamp),
                                       headers={"Authorization": "Bearer " + token, "User-Agent": "python"})
            part = big.with_suffix(".part")
            with urllib.request.build_opener(NoTokenAbroad).open(q, timeout=120) as r, open(part, "wb") as f:
                while block := r.read(1 << 20):
                    f.write(block)
            part.rename(big)
        return stamp

    with ThreadPoolExecutor(3) as pool:
        for s in pool.map(one, FILES):
            print(s, flush=True)
    for stamp in FILES:
        if (INPUTS / f"{stamp}.npz").exists():
            continue
        out = {}
        with h5py.File(DATA / f"{stamp}.h5") as f:
            for b in BANDS:
                g = f[f"Band{b}nm"]
                lunar = g["Geolocation/Lunar"]
                lat = lunar["Latitude"][:]
                on = np.isfinite(lat)
                r, c = np.nonzero(on)
                pad = int(0.6 * max(np.ptp(r), np.ptp(c))) + 8
                box = np.s_[max(0, r.min() - pad):r.max() + pad + 1, max(0, c.min() - pad):c.max() + pad + 1]
                for name, a in (("image", g["Image"][box]), ("lat", lat[box]), ("lon", lunar["Longitude"][box]),
                                ("sun", lunar["SunAngleZenith"][box]), ("view", lunar["ViewAngleZenith"][box])):
                    out[f"{name}{b}"] = a.astype(np.float32)
        np.savez_compressed(INPUTS / f"{stamp}.npz", **out)
        print(stamp, "reduced", out["image551"].shape, flush=True)


# --- the candidates -------------------------------------------------------------------------------------------------
def otsu(x):
    h, edges = np.histogram(x, 256)
    mid = 0.5 * (edges[1:] + edges[:-1])
    n0, s0 = np.cumsum(h), np.cumsum(h * mid)
    n1, s1 = n0[-1] - n0, s0[-1] - s0
    with np.errstate(divide="ignore", invalid="ignore"):
        between = n0 * n1 * (s0 / n0 - s1 / n1) ** 2
    return mid[np.nanargmax(between)]


class Surface:
    """The candidates' fields on the 0.5° near-side grid (rows from 70° S, columns from 90° W)."""

    def __init__(self):
        from PIL import Image
        m, e = sp.load_grid("mdrhap"), sp.load_grid("emp")
        self.lat = 0.5 * (m["lat_edges"][1:] + m["lat_edges"][:-1])
        self.lon = 0.5 * (m["lon_edges"][1:] + m["lon_edges"][:-1])
        mean = lambda g: np.where(g["valid"] >= 0.5 * g["pixels"], g["mean"], np.nan)  # noqa: E731
        hap, emp = mean(m), np.full(m["mean"].shape, np.nan)
        first = int(np.searchsorted(m["lat_edges"], e["lat_edges"][0]))
        emp[:, first:first + e["mean"].shape[1]] = mean(e)
        for sign in (1, -1):
            south_north = sign * self.lat
            edge, beyond = (south_north > 50) & (south_north < 60), south_north > 60
            for b in range(7):
                emp[b, beyond] = hap[b, beyond] * np.nanmedian(emp[b, edge] / hap[b, edge])
        self.k = weights(sp.WAC_NM[1:])  # as moon-spatial-colour's Colour: from 360 nm
        self.Y = np.tensordot(self.k, emp[1:], 1)
        rows, cols = sp.param_index(self.lat[:, None], self.lon[None, :], "half")
        shape = self.Y.shape
        p = sp.params_at(sp.load_params(), np.broadcast_to(rows, shape), np.broadcast_to(cols, shape))
        self.p = {n: v[1:] for n, v in p.items()}
        self.highland = self.Y > np.exp(otsu(np.log(self.Y[np.isfinite(self.Y)])))
        median = lambda v, on: np.nanmedian(v[:, on], axis=1)  # noqa: E731
        whole = np.isfinite(self.Y)
        self.global_p = {n: median(v, whole) for n, v in self.p.items()}
        self.class_p = {n: np.stack([median(v, whole & ~self.highland), median(v, whole & self.highland)], axis=1)
                        for n, v in self.p.items()}
        img = np.asarray(Image.open(LAB.parent / "public/textures/moon.jpg").convert("RGB"), dtype=float) / 255
        lin = np.where(img <= 0.04045, img / 12.92, ((img + 0.055) / 1.055) ** 2.4) @ np.array([0.2126, 0.7152, 0.0722])
        h, w = lin.shape
        r = np.floor((90 - (90 - (np.arange(h) + 0.5) * 180 / h)) * 2).astype(int)  # half degrees from the north
        c = np.floor(((np.arange(w) + 0.5) * 360 / w) * 2).astype(int)
        total, n = np.zeros((360, 720)), np.zeros((360, 720))
        np.add.at(total, (r[:, None], c[None, :]), lin)
        np.add.at(n, (r[:, None], c[None, :]), 1)
        half = (total / n)[::-1]  # from the south
        self.jpg = half[40:320, 180:540]
        assert self.jpg.shape == shape

    def predict(self, lat, lon, mu0, mu, cos_g):
        """{law: relative radiance} at the places (1-D arrays); NaN without data. Bilinear on the cells."""
        at = [(lat - self.lat[0]) / 0.5, (lon - self.lon[0]) / 0.5]
        pick = lambda a: ndimage.map_coordinates(a, at, order=1, cval=np.nan, prefilter=False)  # noqa: E731
        Y, jpg = pick(self.Y), pick(self.jpg)
        r, c = (np.clip(np.rint(x).astype(int), 0, n - 1) for x, n in zip(at, self.Y.shape))
        with np.errstate(all="ignore"):
            ls = mu0 / (mu0 + mu)

            def law(p):
                here = sp.hapke(p, mu0[None], mu[None], cos_g, "back", "iso2002")
                there = sp.hapke(p, *sp.fixed_geometry(30, 0, 30), "back", "iso2002")
                return (self.k[:, None] * here).sum(axis=0) / (self.k[:, None] * there).sum(axis=0)

            out = dict(M0=jpg * ls, M1=Y * ls,
                       M2=Y * law({n: v[:, None] for n, v in self.global_p.items()}),
                       M3=Y * law({n: v[:, self.highland[r, c].astype(int)] for n, v in self.class_p.items()}),
                       M4=Y * law({n: v[:, r, c] for n, v in self.p.items()}))
        return out


# --- one image ------------------------------------------------------------------------------------------------------
def normals(lat, lon):
    a, o = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(a) * np.cos(o), np.cos(a) * np.sin(o), np.sin(a)], axis=-1)


def direction(n, zenith):
    """The unit vector whose angle from each normal is `zenith`, by least squares."""
    ok = np.isfinite(zenith) & (zenith < 85)
    v, *_ = np.linalg.lstsq(n[ok].astype(float), np.cos(np.radians(zenith[ok])).astype(float), rcond=None)
    worst = float(np.percentile(np.abs(n[ok] @ (v / np.linalg.norm(v)) - np.cos(np.radians(zenith[ok]))), 99))
    return v / np.linalg.norm(v), float(np.linalg.norm(v)), worst


def read_band(z, b, surface, shifted=True):
    image, lat, lon = z[f"image{b}"].astype(float), z[f"lat{b}"].astype(float), z[f"lon{b}"].astype(float)
    on = np.isfinite(lat) & np.isfinite(lon) & np.isfinite(z[f"view{b}"]) & np.isfinite(z[f"sun{b}"])
    lon = np.where(lon > 180, lon - 360, lon)
    r, c = np.nonzero(on)
    centre, radius = (r.mean(), c.mean()), np.sqrt(on.sum() / np.pi)
    yy, xx = np.indices(image.shape)
    far = np.hypot(yy - centre[0], xx - centre[1]) / radius
    ring = (far > 1.3) & (far < 2) & np.isfinite(image)
    image = image - np.median(image[ring])
    n = normals(lat[on], lon[on])
    o, on_len, on_worst = direction(n, z[f"view{b}"][on])
    s, sn_len, sn_worst = direction(n, z[f"sun{b}"][on])
    mu, mu0, cos_g = n @ o, n @ s, float(o @ s)
    east = np.cross([0, 0, 1.0], o)
    east /= np.linalg.norm(east)
    north = np.cross(o, east)
    pred = surface.predict(lat[on], lon[on], np.clip(mu0, 1e-9, 1), np.clip(mu, 1e-9, 1), cos_g)
    good = np.all([np.isfinite(v) for v in pred.values()], axis=0) & (mu > 0)
    fit = good & (mu > np.cos(np.radians(70))) & (mu0 > 0.02)
    best = (-2.0, 0.0, 0.0)
    steps = np.arange(-4, 4.01, 0.5)
    ref = pred["M1"][fit] - pred["M1"][fit].mean()
    ref /= np.linalg.norm(ref)
    for dy in steps:
        for dx in steps:
            v = ndimage.map_coordinates(image, [r[fit] + dy, c[fit] + dx], order=1)
            v = v - v.mean()
            q = float(v @ ref / np.linalg.norm(v))
            if q > best[0]:
                best = (q, float(dy), float(dx))
    dy, dx = best[1:] if shifted else (0.0, 0.0)
    seen = ndimage.map_coordinates(image, [r + dy, c + dx], order=1)
    return dict(seen=seen, pred=pred, good=good, lit=mu0 > 0, x=n @ east, y=n @ north, lat=lat[on], lon=lon[on],
                radius=radius, shift=best[1:], correlation=best[0], phase=float(np.degrees(np.arccos(cos_g))),
                observer=[float(np.degrees(np.arcsin(o[2]))), float(np.degrees(np.arctan2(o[1], o[0])))],
                geometry=[on_len, on_worst, sn_len, sn_worst])


def patches(bands, key, full_share=0.9):
    """Per patch, Y of the image and of each candidate, each normalised to its sum. key(band) → id per pixel."""
    ids = [key(b) for b in bands]
    size = 1 + max(int(i.max()) for i in ids)
    use = np.ones(size, bool)
    for b, i in zip(bands, ids):
        n = np.bincount(i, weights=(b["good"] & b["lit"]).astype(float), minlength=size)
        if full_share:
            use &= n >= full_share * (sp.PATCH * b["radius"]) ** 2
        else:
            use &= (n >= 20) & (n >= 0.9 * np.bincount(i, minlength=size))
    k = weights(BANDS)
    out = {law: np.zeros(size) for law in ("seen", *LAWS)}
    for b, i, w in zip(bands, ids, k):
        on = b["good"] & b["lit"]
        for law in out:
            v = b["seen"] if law == "seen" else b["pred"][law]
            total = np.bincount(i, weights=np.where(on, v, 0), minlength=size)
            count = np.bincount(i, weights=on.astype(float), minlength=size)
            mean = np.where(use, total / np.maximum(count, 1), 0)
            out[law] += w * mean / mean.sum()
    return use, out


def disc_key(b):
    q = lambda v: np.floor(v / sp.PATCH).astype(int) + 20  # noqa: E731
    return q(b["x"]) * 40 + q(b["y"])


def cell_key(b):
    return np.floor((b["lat"] + 90) / 4).astype(int) * 100 + np.floor((b["lon"] + 180) / 4).astype(int)


def magnitudes(use, out, law):
    return -2.5 * np.log10(out[law][use] / out["seen"][use])


def stats(dm):
    return dict(rms=float(np.sqrt(np.mean(dm**2))), p95=float(np.percentile(np.abs(dm), 95)), patches=len(dm))


def one_date(args):
    stamp, z, surface, shifted = args
    bands = [read_band(z, b, surface, shifted) for b in BANDS]
    use, out = patches(bands, disc_key)
    cells_use, cells = patches(bands, cell_key, 0)
    residual = {law: np.full(len(cells_use), np.nan) for law in LAWS}
    for law in LAWS:
        residual[law][cells_use] = magnitudes(cells_use, cells, law)
    return dict(date=stamp, phase=bands[1]["phase"], observer=bands[1]["observer"], radius=float(bands[1]["radius"]),
                shifts=[b["shift"] for b in bands], correlation=min(b["correlation"] for b in bands),
                geometry=[b["geometry"] for b in bands], laws={law: stats(magnitudes(use, out, law)) for law in LAWS},
                residual=residual, maps=dict(ids=np.nonzero(use)[0], **{law: magnitudes(use, out, law) for law in LAWS}))


def judge(rows):
    kept = [r for r in rows if r["correlation"] >= 0.9]
    floors = {}
    for law in LAWS:
        res = np.full((len(kept), 6000), np.nan)
        for i, r in enumerate(kept):
            res[i, :len(r["residual"][law])] = r["residual"][law]
        pairs = []
        for i in range(len(kept)):
            for j in range(i):
                d = res[i] - res[j]
                d = d[np.isfinite(d)]
                pairs.append(float(np.sqrt(np.mean((d - d.mean()) ** 2) / 2)))
        floors[law] = float(np.median(pairs))
    floor = min(floors.values())
    table = {law: dict(rms=float(np.median([r["laws"][law]["rms"] for r in kept])),
                       p95=float(np.median([r["laws"][law]["p95"] for r in kept])),
                       worst=max(((r["laws"][law]["rms"], r["date"]) for r in kept)),
                       ) for law in LAWS}
    for t in table.values():
        t["passes"] = t["rms"] <= GATE_RMS and t["p95"] <= GATE_P95
    chosen = next((law for law in LAWS[1:] if table[law]["passes"]), None)
    return dict(rejected=[r["date"] for r in rows if r not in kept], floor=floor, floors=floors, can_judge=floor <= FLOOR,
                table=table, chosen=chosen if floor <= FLOOR else None)


def show(rows, verdict):
    for r in rows:
        print(r["date"][:8], f"g {r['phase']:5.2f}  observer {r['observer'][0]:6.2f} {r['observer'][1]:7.2f}  R {r['radius']:.0f} px "
              f"corr {r['correlation']:.4f} shifts {r['shifts']}", " ".join(f"{k} {v['rms']:.3f}/{v['p95']:.3f}" for k, v in r["laws"].items()),
              r["laws"]["M1"]["patches"])
    print("rejected", verdict["rejected"], f"floor {verdict['floor']:.4f}", {k: round(v, 4) for k, v in verdict["floors"].items()}, "can judge" if verdict["can_judge"] else "CANNOT judge")
    for k, v in verdict["table"].items():
        print(f"  {k} rms {v['rms']:.4f} p95 {v['p95']:.4f} worst {v['worst'][0]:.4f} ({v['worst'][1][:8]})", "passes" if v["passes"] else "fails")
    print("chosen", verdict["chosen"])


# --- the script against itself --------------------------------------------------------------------------------------
def synthetic(surface):
    """Images made from M2 with noise, blur, a background and a shift: M2 must come out near zero, the shift found."""
    rng = np.random.default_rng(1)
    rows = []
    for k, (lat0, lon0, slat, slon) in enumerate([(3, -5, 1, 3), (-5, 6, 0, -4), (1, 2, -1, 12)]):
        z = {}
        o, s = normals(np.array(lat0), np.array(lon0)), normals(np.array(slat), np.array(slon))
        east = np.cross([0, 0, 1.0], o)
        east /= np.linalg.norm(east)
        north = np.cross(o, east)
        R, half = 190.0, 420
        yy, xx = np.mgrid[-half:half, -half:half].astype(float)
        turn = 0.7 * k
        for b, (dy, dx) in zip(BANDS, [(1.0, -2.0), (0.5, 1.5), (-3.0, 0.0)]):
            def disc(oy, ox):
                a, c = (xx - ox) / R, -(yy - oy) / R
                x, y = a * np.cos(turn) - c * np.sin(turn), a * np.sin(turn) + c * np.cos(turn)
                rr = x * x + y * y
                n = x[..., None] * east + y[..., None] * north + np.sqrt(np.clip(1 - rr, 0, 1))[..., None] * o
                lat, lon = np.degrees(np.arcsin(np.clip(n[..., 2], -1, 1))), np.degrees(np.arctan2(n[..., 1], n[..., 0]))
                return rr < 1, n, lat, lon
            on, n, lat, lon = disc(0, 0)
            put = lambda v: np.where(on, v, np.inf).astype(np.float32)  # noqa: E731
            z[f"lat{b}"], z[f"lon{b}"] = put(lat), put(lon)
            z[f"view{b}"] = put(np.degrees(np.arccos(np.clip(n @ o, -1, 1))))
            z[f"sun{b}"] = put(np.degrees(np.arccos(np.clip(n @ s, -1, 1))))
            on, n, lat, lon = disc(dy, dx)
            image = np.zeros(on.shape)
            mu0 = n[on] @ s
            v = surface.predict(np.clip(lat[on], -69.7, 69.7), np.clip(lon[on], -89.7, 89.7), np.clip(mu0, 1e-9, 1), np.clip(n[on] @ o, 1e-9, 1), float(o @ s))["M2"]
            image[on] = np.where(mu0 > 0, np.nan_to_num(v), 0)
            z[f"image{b}"] = 5000 * ndimage.gaussian_filter(image, 0.6) + 40 + rng.normal(0, 5, image.shape)
        rows.append(one_date((f"synthetic{k}", z, surface, True)))
    verdict = judge(rows)
    show(rows, verdict)
    ok = all(r["laws"]["M2"]["rms"] < 0.01 for r in rows) and all(
        np.abs(np.array(r["shifts"]) - [(1.0, -2.0), (0.5, 1.5), (-3.0, 0.0)]).max() <= 0.5 for r in rows)
    print("synthetic", "passed" if ok else "FAILED")
    return ok


def agreement(surface, law):
    """RMS and p95 against M4 at 30°, 60° and 90°: agreement with WAC, not validation."""
    grid = dict(lat_edges=np.arange(-70, 70.1, 0.5), lon_edges=np.arange(-90, 90.1, 0.5))
    d = sp.Disc(grid)
    n = np.stack([d.x, d.y, d.z], axis=-1)
    out = {}
    for g in (30, 60, 90):
        mu0 = n @ sp.sun_direction(g, "waxing")
        p = surface.predict(d.lat, d.lon, np.clip(mu0, 1e-9, 1), d.x, float(np.cos(np.radians(g))))
        good = np.isfinite(p["M4"]) & np.isfinite(p[law]) & (mu0 > 0)
        _, i = np.unique(d.patch, return_inverse=True)
        use = np.bincount(i, weights=good.astype(float)) >= 0.9 * sp.SUB**2
        a, b = (np.bincount(i, weights=np.where(good, p[k], 0))[use] for k in (law, "M4"))
        out[g] = stats(-2.5 * np.log10(a / a.sum() / (b / b.sum())))
    return out


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "judge"
    if mode == "fetch":
        return fetch(sys.argv[2])
    surface = Surface()
    print("maria", f"{np.mean(~surface.highland[np.isfinite(surface.Y)]):.2f} of the near side's cells;",
          "Y", " ".join(f"{q:.4f}" for q in np.nanpercentile(surface.Y, [1, 50, 99])))
    if mode == "synthetic":
        return synthetic(surface)
    t = time.time()
    data = {s: dict(np.load(INPUTS / f"{s}.npz")) for s in FILES}
    with ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(one_date, [(s, data[s], surface, True) for s in FILES]))
        bare = list(pool.map(one_date, [(s, data[s], surface, False) for s in FILES]))
    verdict = judge(rows)
    show(rows, verdict)
    plain = judge(bare)
    print("without the shift:", {k: (round(v["rms"], 4), round(v["p95"], 4)) for k, v in plain["table"].items()}, "chosen", plain["chosen"])
    agree = {law: agreement(surface, law) for law in LAWS[:4]}
    print("against M4:", json.dumps(agree))
    OUT.mkdir(exist_ok=True)
    np.savez_compressed(OUT / "epic_maps.npz", **{f"{r['date']}_{k}": v for r in rows for k, v in r["maps"].items()},
                        **{f"{r['date']}_cells_{k}": v for r in rows for k, v in r["residual"].items()})
    drop = lambda r: {k: v for k, v in r.items() if k not in ("residual", "maps")}  # noqa: E731
    (OUT / "epic.json").write_text(json.dumps(dict(verdict=verdict, unshifted=plain, agreement=agree, dates=[drop(r) for r in rows]),
                                              indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{time.time() - t:.0f} s")


if __name__ == "__main__":
    main()
