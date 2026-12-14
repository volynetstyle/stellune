"""Independent FITS audit. Run with astropy and astropy-healpix, map and mask paths as arguments."""
import hashlib
import json
import sys
from pathlib import Path
import numpy as np
import astropy.units as u
from astropy.coordinates import SkyCoord
from astropy.io import fits
from astropy.wcs import WCS
from astropy_healpix import HEALPix

root = Path(__file__).resolve().parents[1]
field = json.loads((root / 'src/physics/line.json').read_text())
w = WCS(naxis=2)
w.wcs.ctype = ['GLON-CEA', 'GLAT-CEA']
w.wcs.crval = [85.5, 0]
w.wcs.cdelt = [4/512, 4/512]
w.wcs.crpix = [256.5, 256.5 + np.rad2deg(np.sin(np.deg2rad(1))) * 128]
y, x = np.indices((512, 512))
l, b = w.pixel_to_world_values(x, y)
hp = HEALPix(nside=1024, order='nested')
index = hp.lonlat_to_healpix(l*u.deg, b*u.deg)
paths = [Path(path) for path in sys.argv[1:]]
for path, digest in zip(paths, [field['sha256'], 'd9eae52546b61d6fbb592834869ff88adb832f84abe9bebb4b27ca6fa8f8e789'], strict=True):
    assert hashlib.sha256(path.read_bytes()).hexdigest() == digest
values, flags = [fits.getdata(path, 1).field(0)[index] for path in paths]
raw = values.astype(float).reshape(64, 8, 64, 8).mean((1, 3))
r = np.hypot(*np.indices((64, 64)) - 31.5)
rim = np.sort(raw[(r >= 28) & (r <= 32)])
bg = rim[len(rim)//2]
t = np.clip((31-r)/6, 0, 1)
expected = (raw-bg).clip(min=0) * t**2 * (3-2*t)
error = np.abs(expected - np.reshape(field['rayleigh'], (64, 64)))
print('Max error R:', error.max(), 'over half a quantization step:', (error > .05).sum())
print('Mask counts:', np.unique(flags, return_counts=True))
core = (x-255.5)**2 + (y-255.5)**2 < 128**2
print('Central degree radius, STAR and SATUR fraction:', np.mean((flags[core] & 24) == 24))
for row in raw[::-2]:
    print(''.join(' .:-=+*#%@'[int(np.clip(p//55, 0, 9))] for p in row[::-1]))
assert error.max() <= .05
anchors = []
for i, j in [(31, 31), (13, 17), (49, 21), (24, 46), (42, 51), (19, 35), (39, 14)]:
    lon, lat = w.pixel_to_world_values(i*8+3.5, j*8+3.5)
    xyz = SkyCoord(lon*u.deg, lat*u.deg, frame='galactic').icrs.cartesian.xyz.value
    anchors.append(dict(x=i, y=j, icrs=xyz.round(12).tolist(), intensity=round(float(expected[j, i]), 1)))
fixture = root / 'tests/fixtures/line-wcs.json'
if not fixture.exists():
    fixture.write_text(json.dumps(anchors, indent=2) + '\n', newline='\n')
assert anchors == json.loads(fixture.read_text())
