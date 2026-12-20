// Synthetic surfaces for checks/field-oracle.mts and the integrated renderer. They exercise the primitives of
// src/physics/surface.ts at plausible scales. The coefficients are invented and describe no measurement of Jupiter or
// the Sun. Only the Sun's limb law has a physical shape (the usual quadratic law, u ≈ 0.4, 0.26 in the visible).
import type { Surface, Wave } from '../src/physics/surface.ts';

/** Deterministic directions and phases (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Zones: functions of the sine of the parametric latitude. A vortex in the southern hemisphere. */
const jupiter: Surface = {
  id: 'synthetic banded planet',
  waves: [
    { k: [0, 0, 5], amplitude: 0.05, phase: 0.4 },
    { k: [0, 0, 14], amplitude: 0.09, phase: 1.1 },
    { k: [0, 0, 27], amplitude: 0.06, phase: 2.9 },
    { k: [0, 0, 61], amplitude: 0.03, phase: 0.2 },
    // Kilometre scale: 1 km wavelength on a 71 492 km radius. No view the app allows resolves it on a small disc.
    { k: [2e5, 1e5, 3.9e5], amplitude: 0.05, phase: 0 },
  ],
  spots: [{ centre: [0.93, 0, -0.37], east: 0.13, north: 0.07, amplitude: -0.25 }],
};

/** Granules of about 1.3 Mm on a 696 Mm radius: k from 2400 to 4500, random directions, 15 % rms contrast. */
function granulation(): Surface {
  const next = random(20261216),
    waves: Wave[] = [],
    count = 40;
  for (let i = 0; i < count; i++) {
    const z = 2 * next() - 1,
      a = 2 * Math.PI * next(),
      k = 2400 + 2100 * next(),
      s = Math.sqrt(1 - z * z);
    waves.push({
      k: [k * s * Math.cos(a), k * s * Math.sin(a), k * z],
      amplitude: 0.15 * Math.sqrt(2 / count),
      phase: 2 * Math.PI * next(),
    });
  }
  const depth = waves.reduce((s, w) => s + w.amplitude, 0);
  // Keep the sum below one, so that no superposition is negative.
  return {
    id: 'synthetic granulation',
    limb: [0.34, 0.92, -0.26],
    waves: depth < 0.95 ? waves : waves.map((w) => ({ ...w, amplitude: (w.amplitude * 0.95) / depth })),
    spots: [],
  };
}

/** A disc of even radiance: its integral is its area. */
const uniform: Surface = { id: 'uniform disc', limb: [1, 0, 0], waves: [], spots: [] };

/** Convection from a dwarf's fine grain to the few cells of a supergiant. */
const cellular = (frequency: number): Surface => ({
  id: 'synthetic cells ' + frequency,
  limb: [0.34, 0.92, -0.26],
  waves: [],
  spots: [],
  cells: { frequency, contrast: 0.25, seed: 20261216, cycle: 1 },
});

export const FIXTURES = {
  cells: cellular(40),
  giant: cellular(1.5),
  jupiter,
  uniform,
  vortexSpin: 0,
  sun: granulation(),
};
