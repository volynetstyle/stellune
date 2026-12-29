// What sky.mts has written, and the eye's sums over it.
import { readFileSync } from 'node:fs';
import { cornetteShanks } from '../../src/physics/atmosphere.ts';
import { CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../../src/physics/spectralData.ts';
import type { Place } from '../../src/render/state.ts';

export interface Skies {
  place: Place;
  topKm: number;
  views: number[];
  suns: number[];
  azimuths: number;
  steps: number;
  bent: boolean;
  /** 32 numbers for each view and azimuth of each sun: 16 bands of all but the aerosol's light scattered once, 16 of it. */
  values: Float32Array;
}
export function skies(file: string): Skies {
  const bytes = readFileSync(file + '.f32');
  return {
    ...(JSON.parse(readFileSync(file + '.json', 'utf8')) as Omit<Skies, 'values'>),
    values: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)),
  };
}
export const RAD = Math.PI / 180;
/** Per band the weights of X, Y, Z and V′ for a radiance over the irradiance of the Sun. */
export const EYE = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC].map((w, c) =>
  w.map((v, b) => (c === 3 ? 1700 : 683) * v * SOLAR_IRRADIANCE[b]!),
);
export const seen = (bands: ArrayLike<number>, at = 0, over?: readonly number[]) =>
  EYE.map((w) => {
    let sum = 0;
    for (let b = 0; b < 16; b++) sum += w[b]! * bands[at + b]! * (over ? over[b]! : 1);
    return sum;
  });
export const chromaticity = ([x, y, z]: readonly number[]) => {
  const d = x! + 15 * y! + 3 * z!;
  return [(4 * x!) / d, (9 * y!) / d] as const;
};
export const colourApart = (a: readonly number[], b: readonly number[]) => {
  const [u, v] = chromaticity(a),
    [p, q] = chromaticity(b);
  return Math.hypot(u - p, v - q);
};
/** The cosine between a view and a source, both given by elevation, and the azimuth between them. */
export const between = (view: number, source: number, azimuth: number) =>
  Math.cos(view) * Math.cos(source) * Math.cos(azimuth) + Math.sin(view) * Math.sin(source);
export const haze = (s: Skies, cosine: number) => cornetteShanks(cosine, s.place.atmosphere.aerosolAsymmetry);
export const say = (...values: (string | number)[]) =>
  console.log(values.map((v) => (typeof v === 'number' ? v.toFixed(2).padStart(8) : v)).join(' '));
