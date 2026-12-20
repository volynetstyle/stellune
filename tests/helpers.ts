import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verified } from '../src/asset.ts';
import { Ephemeris, type EphemerisManifest } from '../src/astro/ephemeris.ts';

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
