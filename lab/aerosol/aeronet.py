"""AERONET version 3: the days of the study, chosen, fetched and read as the pre-registration says (sections 4 and 5).

usage: aeronet.py <folder> [site ...]      all training sites by default

The names of the test, reserve and mixed sites are refused until constants.json is committed.
"""

import datetime as dt
import hashlib
import http.client
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
TRAINING = {
    "dust": ("Banizoumbou", "Dakar", "Solar_Village"),
    "smoke": ("Abracos_Hill", "Bonanza_Creek", "Mongu"),
    "town": ("GSFC", "Mexico_City", "Shirahama"),
    "country": ("BONDVILLE", "Cart_Site", "Toravere"),
    "sea": ("Ascension_Island", "Midway_Island", "Tahiti"),
}
AIR = {s: air for air, sites in TRAINING.items() for s in sites}
DAYS = 40
SUN = (50, 75)  # zenith angle, degrees
THICK = 0.4  # depth at 440 nm for dust and smoke
BANDS = (440, 675)
URL = "https://aeronet.gsfc.nasa.gov/cgi-bin/"


def allowed(site):
    if site in AIR:
        return
    try:
        run = lambda *a: subprocess.run(["git", *a], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()
        committed = run("ls-tree", "--name-only", "HEAD", "constants.json") and not run("status", "--porcelain", "--", "constants.json")
    except (OSError, subprocess.CalledProcessError):
        committed = False
    if not committed:
        raise PermissionError(f"{site} is not a training site, and constants.json is not committed")


def ask(path, script, site, first, last, more):
    """One answer of the service, kept in a file as soon as it is whole."""
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    q = dict(site=site, year=first.year, month=first.month, day=first.day, year2=last.year, month2=last.month, day2=last.day, if_no_html=1, **more)
    url = URL + script + "?" + "&".join(f"{k}={v}" for k, v in q.items())
    for attempt in range(12):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                text = r.read()
            if not text.lstrip().startswith(b"AERONET"):  # so begins a file without rows too
                raise OSError("not an answer of the service")
            part = path.with_suffix(".part")
            part.write_bytes(text)
            part.replace(path)
            return path
        except (OSError, http.client.HTTPException):
            time.sleep(min(10 * (attempt + 1), 60))
    raise OSError(f"no answer: {path.stem} of {site}")


def fetch(folder, name, script, site, first, last, **more):
    """A file of the service. One of many years is asked for a year at a time, and put together when all of them are there."""
    allowed(site)
    path = Path(folder) / site / f"{name}.txt"
    if path.exists() or first.year == last.year:
        return ask(path, script, site, first, last, more)
    whole = []
    for year in range(first.year, last.year + 1):
        piece = path.with_name(f"{name}-years") / f"{year}.txt"
        ask(piece, script, site, max(first, dt.date(year, 1, 1)), min(last, dt.date(year, 12, 31)), more)
        lines = piece.read_text(encoding="latin-1").splitlines()
        head = next((i for i, l in enumerate(lines) if l.startswith("AERONET_Site") and "," in l), None)
        if head is None:
            continue
        if whole and whole[0] != lines[head]:
            raise ValueError(f"{piece}: other columns than in the years before")
        whole += lines[head + bool(whole) :]
    part = path.with_suffix(".part")
    part.write_text("\n".join(whole) + "\n", encoding="latin-1", newline="\n")
    part.replace(path)
    return path


def rows(path):
    """The header and the rows after it; empty if the service had nothing."""
    lines = Path(path).read_text(encoding="latin-1").replace("<br>", "").splitlines()
    head = next((i for i, l in enumerate(lines) if l.startswith("AERONET_Site") and "," in l), None)
    if head is None:
        return [], []
    names = lines[head].strip().rstrip(",").split(",")
    return names, [f for f in (l.strip().split(",") for l in lines[head + 1 :]) if len(f) > 10]


def moment(row, date=1, clock=2):
    return dt.datetime.strptime(row[date] + " " + row[clock], "%d:%m:%Y %H:%M:%S")


def number(text):
    try:
        v = float(text)
    except ValueError:
        return np.nan
    return np.nan if v <= -999 else v


def order(site, day):
    return hashlib.sha256(f"{site}|{day:%Y-%m-%d}".encode()).hexdigest()


SPAN = (dt.date(1999, 1, 1), dt.date(2019, 12, 31))


def retrievals(folder, site, level):
    """The inversions of all years: {moment: {column: number}}, in the order of time."""
    names, got = rows(fetch(folder, f"inversion{level}", "print_web_data_inv_v3", site, *SPAN, product="ALL", AVG=10, **{f"ALM{level}": 1}))
    return dict(sorted((moment(f), {n: number(v) for n, v in zip(names, f)}) for f in got))


def full(folder, site):
    """Level 2, and what its file leaves empty from the same retrieval at level 1.5.

    The share of spheres is empty in every row of level 2, the index and albedo below a depth of 0.4.
    """
    low = retrievals(folder, site, 15)
    return {t: {k: low[t].get(k, v) if np.isnan(v) else v for k, v in r.items()} for t, r in retrievals(folder, site, 20).items() if t in low}


def candidates(folder, site):
    """The first almucantar of each day, if it meets the conditions, in the order of SHA-256."""
    every = retrievals(folder, site, 20)
    first = {}
    for t in every:
        first.setdefault(t.date(), t)
    thick = THICK if AIR.get(site) in ("dust", "smoke") else 0

    def meets(t):
        r = every[t]
        lee = site == "GSFC" and dt.date(1998, 11, 1) <= t.date() <= dt.date(2001, 11, 30)
        return SUN[0] <= r["Solar_Zenith_Angle_for_Measurement_Start(Degrees)"] <= SUN[1] and r["AOD_Coincident_Input[440nm]"] >= thick and not lee

    return [first[d] for d in sorted(first, key=lambda d: order(site, d)) if meets(first[d])]


def scans(path):
    """Raw scans: [{time, nm, um, sza, position, radiance (W/m2/sr/nm), angle to the Sun}], a row for each band."""
    names, got = rows(path)
    if not got:
        return []
    names = [n for n in names if n]
    column = [float(n) for n in names[11:]]
    n = len(column) // 2
    plane = got[0][7].strip() == "Principal Plane"  # its columns are the angles from the Sun, above it if positive
    if not plane and column[:n] != column[n:]:
        raise ValueError(f"{path}: the two halves of a row differ")
    position = np.array(column if plane else column[:n])
    out = []
    for f in got:
        v = np.array([number(x) for x in f[11 : len(names)]] + [np.nan] * (len(names) - len(f)))
        radiance, angle = v[: position.size] * 0.01, np.abs(position) if plane else v[position.size :]
        radiance[~(radiance > 0)] = np.nan
        out.append(dict(time=moment(f), nm=round(float(f[4])), um=float(f[5]), sza=float(f[6]), position=position, radiance=radiance, angle=angle))
    return out


def depths(path):
    """Direct Sun of level 2: [(moment, {column: number})]."""
    names, got = rows(path)
    return [(moment(f), {n: number(v) for n, v in zip(names, f)}) for f in got]


def near(items, t, minutes):
    """The items of the moment nearest to t, if within so many minutes."""
    if not items:
        return []
    best = min({i["time"] for i in items}, key=lambda s: abs(s - t))
    return [i for i in items if i["time"] == best] if abs(best - t) <= dt.timedelta(minutes=minutes) else []


def day(folder, site, t):
    """All that is measured around an almucantar, or None with the reason if the day does not meet the conditions."""
    d = t.date()
    sun = depths(fetch(folder, f"{d}-sun", "print_web_data_v3", site, d, d, AOD20=1, AVG=10))
    sun = [(s, r) for s, r in sun if all(np.isfinite(r.get(f"AOD_{b}nm", np.nan)) for b in (440, 675, 870))]
    if not sun or min(abs(s - t) for s, _ in sun) > dt.timedelta(minutes=30):
        return None, "no direct Sun within 30 minutes"
    raw = scans(fetch(folder, f"{d}-almucantar", "print_web_data_raw_sky_v3", site, d, d, ALM00=1, AVG=10))
    alm = [near([s for s in raw if s["nm"] == b], t, 5) for b in BANDS]
    if not all(alm):
        return None, "no raw almucantar"
    raw = scans(fetch(folder, f"{d}-plane", "print_web_data_raw_sky_v3", site, d, d, PPL00=1, AVG=10))
    plane = [near([s for s in raw if s["nm"] == b], t, 60) for b in BANDS]
    return dict(site=site, time=t, sun=min(sun, key=lambda s: abs(s[0] - t)), almucantar=[a[0] for a in alm], plane=[p[0] if p else None for p in plane]), None


def days(folder, site, count=DAYS):
    """The first `count` days that meet the conditions, and why the others were passed over."""
    allowed(site)
    taken, why = [], {}
    for t in candidates(folder, site):
        got, reason = day(folder, site, t)
        if got:
            taken.append(got)
        else:
            why[reason] = why.get(reason, 0) + 1
        if len(taken) == count:
            break
    return taken, why


if __name__ == "__main__":
    folder, sites = sys.argv[1], sys.argv[2:] or list(AIR)
    for s in sites:
        allowed(s)

    def one(site):
        retrievals(folder, site, 15)
        got, why = days(folder, site)
        planes = sum(all(g["plane"]) for g in got)
        return f"{AIR.get(site, '?'):8}{site:18} days {len(got):3} of {len(candidates(folder, site)):5}, with a principal plane {planes:3}, passed over {why or 'none'}"

    # three requests at a time: the service is shared
    with ThreadPoolExecutor(3) as pool:
        for line in pool.map(one, sites):
            print(line, flush=True)
