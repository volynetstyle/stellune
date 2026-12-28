import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verified } from '../src/asset.ts';
import { Ephemeris, type EphemerisManifest } from '../src/astro/ephemeris.ts';
import {
  SUNLIGHT_ANGLES,
  SUNLIGHT_CROWD,
  SUNLIGHT_HEIGHTS,
  SUNLIGHT_ROWS,
  SUNLIGHT_SPAN,
  type Sunlight,
} from '../src/physics/sunlight.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
export const projectPath = (path: string) => `${root}${path}`;

/** A file under public/. */
export function publicFile(id: string) {
  const bytes = readFileSync(projectPath('public/' + id));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
export const readAsset = verified(async (id) => publicFile(id));

export function loadEphemeris(): Ephemeris {
  const manifest = JSON.parse(
    readFileSync(projectPath('public/data/ephemeris/manifest.json'), 'utf8'),
  ) as EphemerisManifest;
  return new Ephemeris(manifest, readAsset);
}

/** Angular separation of two (azimuth, elevation) pairs in degrees, in arcseconds. */
export function separationArcsec(az1: number, el1: number, az2: number, el2: number) {
  const r = Math.PI / 180;
  const v = (az: number, el: number) => [
    Math.cos(el * r) * Math.sin(az * r),
    Math.cos(el * r) * Math.cos(az * r),
    Math.sin(el * r),
  ];
  const a = v(az1, el1),
    b = v(az2, el2);
  const cross = Math.hypot(a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!);
  const dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  return (Math.atan2(cross, dot) / r) * 3600;
}

/**
 * As sunlight4 in atmosphere.wgsl, by the height and the angle between the vertical and the source's true place; or as
 * eyeLight4, if the height is that of the table's eye.
 */
export function sunlightAt(
  { depth, dip }: Sunlight,
  radius: number,
  topKm: number,
  height: number,
  angle: number,
  band: number,
  eye = false,
) {
  const r = radius + height,
    rho = Math.sqrt((r - radius) * (r + radius)),
    above = Math.PI / 2 + Math.atan2(rho, radius) + dip - angle;
  if (above <= 0) return 0;
  const t = Math.tan(above / 2),
    x = (((1 + SUNLIGHT_CROWD / SUNLIGHT_SPAN) * t) / (t + SUNLIGHT_CROWD)) * (SUNLIGHT_ANGLES - 1),
    y = eye ? SUNLIGHT_HEIGHTS : (rho / Math.sqrt(topKm * (2 * radius + topKm))) * (SUNLIGHT_HEIGHTS - 1);
  const i = Math.min(Math.floor(x), SUNLIGHT_ANGLES - 2),
    j = Math.min(Math.floor(y), SUNLIGHT_ROWS - 2);
  const at = (i: number, j: number) =>
    depth[4 * (((band >> 2) * SUNLIGHT_ROWS + j) * SUNLIGHT_ANGLES + i) + (band & 3)]!;
  const row = (j: number) => at(i, j) * (1 - x + i) + at(i + 1, j) * (x - i);
  return Math.exp(-(row(j) * (1 - y + j) + row(j + 1) * (y - j)));
}

/** The browser's cache, as far as the app uses it, for vi.stubGlobal('caches', …). `entries` is what it holds. */
export function fakeCaches() {
  const entries = new Map<string, Response>();
  const cache = {
    match: async (url: string) => entries.get(url)?.clone(),
    // What is put again is the newest.
    put: async (url: string, response: Response) => void (entries.delete(url), entries.set(url, response)),
    keys: async () => [...entries.keys()],
    delete: async (url: string) => entries.delete(url),
  };
  return { entries, caches: { open: async () => cache, delete: async () => entries.clear() } };
}
