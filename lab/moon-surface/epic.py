"""Which map and which law replace moon.jpg (PREREGISTRATION.md).

    python -I lab/moon-surface/epic.py fetch      the ten EPIC files to data/epic, reduced to data/epic_small
    python -I lab/moon-surface/epic.py synthetic  the script against images it made itself
    python -I lab/moon-surface/epic.py            out/epic.json
"""
import datetime
import hashlib
import json
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy import ndimage, optimize

HERE = Path(__file__).resolve().parent
LAB = HERE.parent
sys.path.insert(0, str(LAB / "moon-spatial-colour"))
import spatial as sp  # noqa: E402

DATA, INPUTS, OUT = HERE / "data" / "epic", HERE / "data" / "epic_small", HERE / "out"
FILES = ["20150701150950", "20160421123254", "20170113150350", "20200309160350", "20210127150350", "20220116010350",
         "20230106093350", "20240126060350", "20250114083350", "20260105010350"]
URL = "https://data.asdc.earthdata.nasa.gov/asdc-prod-protected/DSCOVR/DSCOVR_EPIC_L1A_LUNAR_V1/{}.{}/epic_1a_lunar_{}_V1.h5"
BANDS = (443, 551, 680)
GATE_RMS, GATE_P95, FLOOR = 0.05, 0.10, 0.025
LAWS = ("M0", "M1", "M2", "M3", "M4")
YBAR = sp.CMF[:, 1] * sp.SOLAR
PIXEL = 15e-6 / 2.82940805  # radians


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
    manifest = {}
    for stamp in FILES:
        big = DATA / f"{stamp}.h5"
        manifest[stamp] = dict(url=URL.format(stamp[:4], stamp[4:6], stamp), bytes=big.stat().st_size,
                               sha256=hashlib.sha256(big.read_bytes()).hexdigest())
        out = {}
        with h5py.File(big) as f:
            for b in BANDS:
                g = f[f"Band{b}nm"]
                a, image = g["Geolocation/Lunar"].attrs, g["Image"][:].astype(float)
                place = lambda who: np.array([float(a[f"{who}_ephemeris_{x}_position"][0]) for x in "xyz"])  # noqa: E731
                moon, craft, sun = place("lunar"), place("dscovr"), place("solar")
                turn = moon_axes(julian(g["Image"].attrs["time"].decode()))
                o, s = turn @ (craft - moon), turn @ (sun - moon)
                e = turn @ -moon
                radius = R_MOON / np.linalg.norm(o) / PIXEL
                bright = image > 0.25 * np.percentile(image, 99.5)
                r, c = np.nonzero(ndimage.binary_opening(bright, iterations=2))
                y0, x0 = max(0, int(r.mean() - 2.1 * radius)), max(0, int(c.mean() - 2.1 * radius))
                box = image[y0:y0 + int(4.2 * radius), x0:x0 + int(4.2 * radius)]
                out |= {f"image{b}": box.astype(np.float32), f"o{b}": o / np.linalg.norm(o), f"s{b}": s / np.linalg.norm(s),
                        f"radius{b}": radius}
                if b == 551:
                    ll = lambda v: tuple(np.round(np.degrees([np.arcsin(v[2] / np.linalg.norm(v)), np.arctan2(v[1], v[0])]), 2))  # noqa: E731
                    print(stamp, "sub-Earth", ll(e), "sub-camera", ll(o), "sub-solar", ll(s), f"radius {radius:.1f} px", box.shape, flush=True)
        np.savez_compressed(INPUTS / f"{stamp}.npz", **out)
    OUT.mkdir(exist_ok=True)
    (OUT / "epic_files.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8", newline="\n")


R_MOON = 1737.4


def julian(text):
    """Days from J2000 (the few seconds between UTC and TDB turn the Moon by 0.01″)."""
    t0 = datetime.datetime(2000, 1, 1, 12)
    return (datetime.datetime.strptime(text, "%Y-%m-%d %H:%M:%S") - t0).total_seconds() / 86400


def moon_axes(d):
    """J2000 → the Moon's mean Earth / polar axes, IAU WGCCRE 2009 (Archinal et al. 2011), to about 150 m."""
    T = d / 36525
    E = np.radians([125.045 - 0.0529921 * d, 250.089 - 0.1059842 * d, 260.008 + 13.0120009 * d, 176.625 + 13.3407154 * d,
                    357.529 + 0.9856003 * d, 311.589 + 26.4057084 * d, 134.963 + 13.0649930 * d, 276.617 + 0.3287146 * d,
                    34.226 + 1.7484877 * d, 15.134 - 0.1589763 * d, 119.743 + 0.0036096 * d, 239.961 + 0.1643573 * d,
                    25.053 + 12.9590088 * d])
    s, c = np.sin(E), np.cos(E)
    ra = 269.9949 + 0.0031 * T + s @ [-3.8787, -0.1204, 0.0700, -0.0172, 0, 0.0072, 0, 0, 0, -0.0052, 0, 0, 0.0043]
    dec = 66.5392 + 0.0130 * T + c @ [1.5419, 0.0239, -0.0278, 0.0068, 0, -0.0029, 0.0009, 0, 0, 0.0008, 0, 0, -0.0009]
    w = 38.3213 + 13.17635815 * d - 1.4e-12 * d * d + s @ [3.5610, 0.1208, -0.0642, 0.0158, 0.0252, -0.0066, -0.0047,
                                                           -0.0046, 0.0028, 0.0052, 0.0040, 0.0019, -0.0044]
    rot = lambda axis, a: np.array([[1, 0, 0], [0, np.cos(a), np.sin(a)], [0, -np.sin(a), np.cos(a)]]) if axis == 0 else np.array(  # noqa: E731
        [[np.cos(a), np.sin(a), 0], [-np.sin(a), np.cos(a), 0], [0, 0, 1]])
    return rot(2, np.radians(w)) @ rot(0, np.radians(90 - dec)) @ rot(2, np.radians(90 + ra))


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


def sky_axes(o):
    east = np.cross([0, 0, 1.0], o)
    east /= np.linalg.norm(east)
    return east, np.cross(o, east)


def to_image(x, y, radius, where):
    """Row and column of a place of the disc (x east, y north, in radii); where = (row, column, roll, hand)."""
    row, col, roll, hand = where
    c, s = np.cos(roll), np.sin(roll)
    return row - radius * (y * c - x * s), col + hand * radius * (x * c + y * s)


def from_image(r, c, radius, where):
    row, col, roll, hand = where
    a, b = hand * (c - col) / radius, -(r - row) / radius
    k, s = np.cos(roll), np.sin(roll)
    return a * k - b * s, a * s + b * k


def register(image, surface, o, s, radius, law):
    east, north = sky_axes(o)
    g = np.arange(-0.95, 0.951, 0.01)
    x, y = (v.ravel() for v in np.meshgrid(g, g))
    on = x * x + y * y < np.sin(np.radians(70)) ** 2
    x, y = x[on], y[on]
    n = x[:, None] * east + y[:, None] * north + np.sqrt(1 - x * x - y * y)[:, None] * o
    v = surface.predict(np.degrees(np.arcsin(n[:, 2])), np.degrees(np.arctan2(n[:, 1], n[:, 0])), np.clip(n @ s, 1e-9, 1), n @ o, float(o @ s))[law]
    ok = np.isfinite(v) & (n @ s > 0.02)
    x, y, v = x[ok], y[ok], v[ok] - v[ok].mean()
    v /= np.linalg.norm(v)
    smooth = ndimage.gaussian_filter(image, 1.0)

    def fit(where, picture=smooth):
        a = ndimage.map_coordinates(picture, to_image(x, y, radius, where), order=1)
        a = a - a.mean()
        return float(a @ v / max(np.linalg.norm(a), 1e-12))

    bright = ndimage.binary_opening(image > 0.25 * np.percentile(image, 95), iterations=2)
    r, c = np.nonzero(bright)
    start = [r.mean(), c.mean()]
    coarse = max((fit((*start, roll, hand)), roll, hand) for hand in (1, -1) for roll in np.radians(np.arange(0, 360, 3)))
    found = optimize.minimize(lambda q: -fit((*q, coarse[2])), [*start, coarse[1]], method="Nelder-Mead",
                              options=dict(initial_simplex=[[*start, coarse[1]], [start[0] + 3, start[1], coarse[1]],
                                                            [start[0], start[1] + 3, coarse[1]], [*start, coarse[1] + 0.05]],
                                           xatol=1e-3, fatol=1e-9, maxiter=600))
    where = (*found.x, coarse[2])
    return where, fit(where, image)


def read_band(z, b, surface, law="M1"):
    image, o, s, radius = z[f"image{b}"].astype(float), z[f"o{b}"], z[f"s{b}"], float(z[f"radius{b}"])
    image = np.nan_to_num(image)
    where, q = register(image, surface, o, s, radius, law)
    rows, cols = np.indices(image.shape)
    x, y = from_image(rows, cols, radius, where)
    far = np.hypot(x, y)
    image = image - np.median(image[(far > 1.3) & (far < 2)])
    on = far < 1
    x, y = x[on], y[on]
    east, north = sky_axes(o)
    n = x[:, None] * east + y[:, None] * north + np.sqrt(1 - x * x - y * y)[:, None] * o
    lat, lon = np.degrees(np.arcsin(n[:, 2])), np.degrees(np.arctan2(n[:, 1], n[:, 0]))
    mu, mu0, cos_g = n @ o, n @ s, float(o @ s)
    pred = surface.predict(lat, lon, np.clip(mu0, 1e-9, 1), np.clip(mu, 1e-9, 1), cos_g)
    good = np.all([np.isfinite(v) for v in pred.values()], axis=0)
    return dict(seen=image[on], pred=pred, good=good, lit=mu0 > 0, x=x, y=y, lat=lat, lon=lon, radius=radius,
                where=[float(v) for v in where], correlation=q, phase=float(np.degrees(np.arccos(cos_g))),
                observer=[float(np.degrees(np.arcsin(o[2]))), float(np.degrees(np.arctan2(o[1], o[0])))])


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
    stamp, z, surface, law = args
    bands = [read_band(z, b, surface, law) for b in BANDS]
    use, out = patches(bands, disc_key)
    cells_use, cells = patches(bands, cell_key, 0)
    residual = {law: np.full(len(cells_use), np.nan) for law in LAWS}
    for law in LAWS:
        residual[law][cells_use] = magnitudes(cells_use, cells, law)
    return dict(date=stamp, phase=bands[1]["phase"], observer=bands[1]["observer"], radius=float(bands[1]["radius"]),
                where=[b["where"] for b in bands], correlation=min(b["correlation"] for b in bands),
                laws={law: stats(magnitudes(use, out, law)) for law in LAWS},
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
              f"corr {r['correlation']:.4f} roll " + " ".join(f"{np.degrees(w[2]) % 360:.2f}" for w in r["where"]) + f" hand {[w[3] for w in r['where']]}", " ".join(f"{k} {v['rms']:.3f}/{v['p95']:.3f}" for k, v in r["laws"].items()),
              r["laws"]["M1"]["patches"])
    print("rejected", verdict["rejected"], f"floor {verdict['floor']:.4f}", {k: round(v, 4) for k, v in verdict["floors"].items()}, "can judge" if verdict["can_judge"] else "CANNOT judge")
    for k, v in verdict["table"].items():
        print(f"  {k} rms {v['rms']:.4f} p95 {v['p95']:.4f} worst {v['worst'][0]:.4f} ({v['worst'][1][:8]})", "passes" if v["passes"] else "fails")
    print("chosen", verdict["chosen"])


# --- the script against itself --------------------------------------------------------------------------------------
def synthetic(surface):
    """Images made from M2 with noise, blur, a background and a turn: M2 must come out near zero, the place found."""
    rng = np.random.default_rng(1)
    rows, places = [], []
    for k, (lat0, lon0, slat, slon) in enumerate([(3, -5, 1, 3), (-5, 6, 0, -4), (1, 2, -1, 12)]):
        o, s = normals(np.array(lat0), np.array(lon0)), normals(np.array(slat), np.array(slon))
        east, north = sky_axes(o)
        z, radius, truth = {}, 175.3 + 3 * k, []
        for b, (dy, dx) in zip(BANDS, [(1.0, -2.0), (0.5, 1.5), (-3.0, 0.3)]):
            where = (368 + dy, 371 + dx, 0.7 + 1.9 * k, 1)
            yy, xx = np.indices((740, 740)).astype(float)
            x, y = from_image(yy, xx, radius, where)
            on = x * x + y * y < 1
            x, y = x[on], y[on]
            n = x[:, None] * east + y[:, None] * north + np.sqrt(1 - x * x - y * y)[:, None] * o
            mu0 = n @ s
            v = surface.predict(np.clip(np.degrees(np.arcsin(n[:, 2])), -69.7, 69.7), np.clip(np.degrees(np.arctan2(n[:, 1], n[:, 0])), -89.7, 89.7),
                                np.clip(mu0, 1e-9, 1), np.clip(n @ o, 1e-9, 1), float(o @ s))["M2"]
            image = np.zeros(on.shape)
            image[on] = np.where(mu0 > 0, np.nan_to_num(v), 0)
            z |= {f"image{b}": 5000 * ndimage.gaussian_filter(image, 0.6) + 40 + rng.normal(0, 5, image.shape), f"o{b}": o, f"s{b}": s, f"radius{b}": radius}
            truth.append(where)
        rows.append(one_date((f"synthetic{k}", z, surface, "M1")))
        places.append(truth)
    verdict = judge(rows)
    show(rows, verdict)
    off = [np.array(r["where"]) - np.array(t) for r, t in zip(rows, places)]
    turn = lambda v: abs((v + np.pi) % (2 * np.pi) - np.pi)  # noqa: E731
    print("worst place", max(np.abs(d[:, :2]).max() for d in off), "px; worst roll", np.degrees(max(turn(d[:, 2]).max() for d in off)), "deg")
    ok = all(r["laws"]["M2"]["rms"] < 0.01 for r in rows) and all(np.abs(d[:, :2]).max() < 0.5 and (d[:, 3] == 0).all() for d in off)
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
        rows = list(pool.map(one_date, [(s, data[s], surface, "M1") for s in FILES]))
        bare = list(pool.map(one_date, [(s, data[s], surface, "M4") for s in FILES]))
    verdict = judge(rows)
    show(rows, verdict)
    plain = judge(bare)
    print("one hand:", len({w[3] for r in rows for w in r["where"]}) == 1)
    print("registered to M4:", {k: (round(v["rms"], 4), round(v["p95"], 4)) for k, v in plain["table"].items()}, "chosen", plain["chosen"])
    agree = {law: agreement(surface, law) for law in LAWS[:4]}
    print("against M4:", json.dumps(agree))
    OUT.mkdir(exist_ok=True)
    np.savez_compressed(OUT / "epic_maps.npz", **{f"{r['date']}_{k}": v for r in rows for k, v in r["maps"].items()},
                        **{f"{r['date']}_cells_{k}": v for r in rows for k, v in r["residual"].items()})
    drop = lambda r: {k: v for k, v in r.items() if k not in ("residual", "maps")}  # noqa: E731
    (OUT / "epic.json").write_text(json.dumps(dict(verdict=verdict, registered_to_M4=plain, agreement=agree, dates=[drop(r) for r in rows]),
                                              indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{time.time() - t:.0f} s")


if __name__ == "__main__":
    main()
