// node --experimental-strip-types tools/build-line.mts path/to/Halpha_fwhm06_1024.fits
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pixelOf } from '../src/astro/healpix.ts';

const fits = readFileSync(process.argv[2]!);
const sha256 = createHash('sha256').update(fits).digest('hex');
if (sha256 !== '8daaf304acc1c320096a0c41667bc8a5ae272b4208d64e003b7d2c1ba9512936')
  throw Error('Expected Finkbeiner v1.1 Halpha_fwhm06_1024.fits from NASA LAMBDA');
const header = fits.toString('ascii', 0, 8640);
if (
  fits.length < 8640 + 12582912 * 4 ||
  ![
    "BUNIT   = 'R ",
    "ORDERING= 'NESTED",
    'NSIDE   =                 1024',
    'NAXIS1  =                    4',
    "TFORM1  = 'E",
  ].every((key) => header.includes(key))
)
  throw Error('Unexpected FITS layout');

const n = 64,
  rad = Math.PI / 180,
  step = (4 * rad) / n;
const longitude = 85.5 * rad,
  z = Math.sin(-rad);
const rim: number[] = [];
const cells = Array.from({ length: n * n }, (_, i) => {
  const x = (i % n) + 0.5 - n / 2,
    y = Math.floor(i / n) + 0.5 - n / 2;
  let sum = 0;
  for (let j = 0; j < 8; j++)
    for (let k = 0; k < 8; k++) {
      const l = longitude + (x + (j - 3.5) / 8) * step,
        b = z + (y + (k - 3.5) / 8) * step;
      const r = Math.sqrt(1 - b * b);
      const p = pixelOf(10, [r * Math.cos(l), r * Math.sin(l), b]);
      const value = fits.readFloatBE(8640 + 4 * p);
      if (!Number.isFinite(value) || value < -100) throw Error('Missing intensity');
      sum += value / 64;
    }
  const radius = Math.hypot(x, y);
  if (radius >= 28 && radius <= 32) rim.push(sum);
  return { radius, sum };
});
const background = rim.sort((a, b) => a - b)[Math.floor(rim.length / 2)]!;
const rayleigh = cells.map(({ radius, sum }) => {
  const t = Math.min(1, Math.max(0, (31 - radius) / 6));
  return Math.round(Math.max(0, sum - background) * t * t * (3 - 2 * t) * 10) / 10;
});
console.log({ sha256, background, peak: Math.max(...rayleigh) });
writeFileSync(
  new URL('../src/physics/line.json', import.meta.url),
  JSON.stringify({ sha256, background, longitude, z, step, n, wavelength: 656.28, rayleigh }) + '\n',
);
