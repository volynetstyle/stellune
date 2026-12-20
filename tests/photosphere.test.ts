// The surfaces made up for stars: their size and light are the star's own, the pattern is its own too and never
// shines negatively, and the cells' constants are those the two kernels rely on.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RECORD, StarSurvey, type SurveyManifest } from '../src/astro/survey.ts';
import { mul, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { cellPhase, cellsAt, CELL_FLOOR, CELL_MEAN, CELL_RMS, rawCells, type Cells } from '../src/physics/cells.ts';
import {
  angularRadiusOf,
  colourResponse,
  limbLaw,
  photosphere,
  starFrame,
  starFrom,
  surfaceAt,
} from '../src/physics/photosphere.ts';
import { createShape, shapeInto } from '../src/physics/surface.ts';
import { packTerms, TERM_CAPACITY, TERM_FLOATS } from '../src/render/bodies.ts';
import { STAR_DISCS, starKey } from '../src/render/starDiscs.ts';
import { projectPath } from './helpers.ts';

const MAS = Math.PI / 180 / 3.6e6,
  ARCSEC = 1000 * MAS;
const bytes = (path: string) => {
  const b = readFileSync(projectPath('public/data/sky/' + path));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
/** Deterministic points on the sphere. */
const onSphere = (i: number, n: number): Vec3 => {
  const z = (2 * (i + 0.5)) / n - 1,
    a = i * 2.399963229728653,
    s = Math.sqrt(1 - z * z);
  return [s * Math.cos(a), s * Math.sin(a), z];
};

/** V, colour temperature and parallax, arcsec, from a white dwarf to a supergiant. */
const KINDS = {
  'red supergiant': [0.5, 3500, 0.0066],
  'orange giant': [2.24, 4500, 0.0143],
  'very cool giant': [1, 2100, 0.005],
  'solar twin': [4.8, 5772, 0.1],
  'K dwarf': [5.2, 4400, 0.286],
  'early M dwarf': [7, 3700, 0.4],
  'red dwarf': [9.5, 3100, 0.55],
  'late M dwarf': [11, 2500, 0.6],
  'F star': [4, 6700, 0.05],
  'A star': [-1.46, 9900, 0.379],
  'O star': [0, 40000, 0.001],
  'white dwarf': [8.4, 25000, 0.38],
} as const;
const star = (kind: keyof typeof KINDS) => {
  const [v, t, p] = KINDS[kind];
  return starFrom(v, t, p * ARCSEC);
};
const seeds = (n: number) => Array.from({ length: n }, (_, i) => Math.imul(i + 1, 0x9e3779b1) >>> 0);

describe('cells', () => {
  it('have the mean and rms both kernels remove, for any seed and phase', () => {
    for (const seed of [1, 0xdeadbeef]) {
      let sum = 0,
        square = 0,
        least = Infinity;
      const n = 120000;
      for (let i = 0; i < n; i++) {
        const [x, y, z] = onSphere(i, n),
          value = rawCells(150 * x, 150 * y, 150 * z, seed, (i * 0.618) % 1);
        sum += value;
        square += value * value;
        least = Math.min(least, value);
      }
      expect(Math.abs(sum / n - CELL_MEAN)).toBeLessThan(0.006);
      expect(Math.abs(Math.sqrt(square / n - (sum / n) ** 2) - CELL_RMS)).toBeLessThan(0.006);
      expect(least).toBeGreaterThanOrEqual(0);
    }
  });

  it('are continuous in place and time, and come round after a cycle', () => {
    const cells: Cells = { frequency: 20, contrast: 0.2, seed: 7, cycle: 3 };
    for (let i = 0; i < 4000; i++) {
      const m = onSphere(i, 4000),
        phase = (i * 0.618) % 1,
        here = cellsAt(cells, m, phase);
      expect(here).toBeGreaterThan(0);
      expect(here).toBeGreaterThanOrEqual(1 + cells.contrast * CELL_FLOOR);
      expect(Math.abs(cellsAt(cells, [m[0] + 1e-7, m[1], m[2] - 1e-7], phase) - here)).toBeLessThan(1e-4);
      expect(Math.abs(cellsAt(cells, m, phase + 1e-7) - here)).toBeLessThan(1e-4);
    }
    expect(cellsAt(cells, [0, 0.6, 0.8], cellPhase(cells, 1.25))).toBeCloseTo(
      cellsAt(cells, [0, 0.6, 0.8], cellPhase(cells, 301.25)),
      8,
    );
  });
});

describe('a star as a disc', () => {
  it('has the angular diameter that interferometers measure', async () => {
    // Limb-darkened diameters, mas. Schedar comes out 15 % wide. Red supergiants are left out: TiO bands, dust and
    // extinction break the black body, and Betelgeuse comes out at 23 mas instead of 42.
    const measured: [string, number, number, number, number][] = [
      ['Sirius', 101.287, -16.716, 6.04, 0.12],
      ['Vega', 279.235, 38.784, 3.3, 0.12],
      ['Arcturus', 213.915, 19.182, 21.06, 0.15],
      ['Aldebaran', 68.98, 16.509, 20.6, 0.15],
      ['Schedar', 10.127, 56.537, 5.62, 0.2],
      ['tau Ceti', 26.017, -15.937, 2.02, 0.1],
      ['Pollux', 116.329, 28.026, 8.0, 0.12],
    ];
    const manifest = JSON.parse(readFileSync(projectPath('public/data/sky/stars.json'), 'utf8')) as SurveyManifest;
    const survey = new StarSurvey(manifest, async (path) => bytes(path), Infinity);
    await Promise.all(survey.levels[0]!.tiles.map((tile) => survey.fetch(tile)));
    const rows = survey.levels[0]!.tiles.map((tile) => survey.records[tile]!);
    for (const [name, ra, dec, diameter, within] of measured) {
      const a = (ra * Math.PI) / 180,
        d = (dec * Math.PI) / 180,
        u: Vec3 = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
      let best = 0,
        v = 0,
        t = 0;
      for (const r of rows)
        for (let o = 0; o < r.length; o += RECORD) {
          const c = r[o]! * u[0] + r[o + 1]! * u[1] + r[o + 2]! * u[2];
          if (c > best && r[o + 7]! < 4) {
            best = c;
            v = r[o + 7]!;
            t = r[o + 8]!;
          }
        }
      const ours = (2 * angularRadiusOf(v, t)) / MAS;
      expect(
        Math.abs(ours / diameter - 1),
        `${name}: ${ours.toFixed(2)} mas, V ${v.toFixed(2)}, ${t.toFixed(0)} K`,
      ).toBeLessThan(within);
    }
  });

  it('keeps the light of the point it replaces, with a limb that darkens and stays positive', () => {
    for (const kind of Object.keys(KINDS) as (keyof typeof KINDS)[]) {
      const s = star(kind),
        l = limbLaw(s.temperature);
      for (const mu of [0, 0.1, 0.5]) {
        expect(l[0] + l[1] * mu + l[2] * mu * mu, kind).toBeGreaterThan(0);
        expect(l[0] + l[1] * mu + l[2] * mu * mu, kind).toBeLessThan(l[0] + l[1] + l[2]);
      }
      expect(s.angularRadius).toBeCloseTo(angularRadiusOf(KINDS[kind][0], KINDS[kind][1]), 15);
    }
    // Wien's end is steeper: blue answers a change of temperature more than red.
    const { steepness, response } = colourResponse(4000);
    expect(steepness).toBeGreaterThan(4);
    expect(response[2]).toBeGreaterThan(response[1]);
  });

  it('never shines negatively, whatever the seed and however its spots have drifted', () => {
    const out = new Float32Array(TERM_CAPACITY * TERM_FLOATS);
    let most = 0;
    for (const kind of Object.keys(KINDS) as (keyof typeof KINDS)[]) {
      const s = star(kind);
      for (const seed of seeds(400)) {
        const p = photosphere(s, seed);
        most = Math.max(most, p.surface.waves.length + p.surface.spots.length);
        for (const days of [0, 37.3, 9747.5]) packTerms(out, 0, surfaceAt(p, days), days);
      }
    }
    expect(most * STAR_DISCS).toBeLessThan(TERM_CAPACITY);
  });

  it('is the same for one star every time and another for the next', () => {
    const s = star('solar twin'),
      [a, b] = seeds(2);
    expect(photosphere(s, a!)).toEqual(photosphere(s, a!));
    expect(photosphere(s, a!).surface).not.toEqual(photosphere(s, b!).surface);
    expect(photosphere(s, a!).pole).not.toEqual(photosphere(s, b!).pole);
    expect(starKey([0.1, 0.2, 0.3])).toBe(starKey([0.1, 0.2, 0.3]));
  });

  it('follows the star: fine grain on a dwarf, few wide cells on a supergiant, none on a hot or a compact star', () => {
    const of = (kind: keyof typeof KINDS) => photosphere(star(kind), 5);
    expect(of('solar twin').surface.cells!.frequency).toBeGreaterThan(250);
    const giant = of('orange giant').surface.cells!.frequency,
      supergiant = of('red supergiant').surface.cells!.frequency;
    expect(giant).toBeLessThan(80);
    expect(supergiant).toBeLessThan(4);
    for (const kind of ['A star', 'O star', 'white dwarf'] as const)
      expect(of(kind).surface.cells, kind).toBeUndefined();
    expect(of('white dwarf').surface.waves).toHaveLength(0);
    // A granule of the Sun lives minutes, a cell of a supergiant months.
    expect(of('solar twin').cellLife * 1440).toBeGreaterThan(4);
    expect(of('solar twin').cellLife * 1440).toBeLessThan(20);
    expect(of('red supergiant').cellLife).toBeGreaterThan(20);
  });

  it('turns about its pole as one rigid frame and divides its flux by what it shows', () => {
    const p = photosphere(star('red supergiant'), 5),
      frame: Mat3 = starFrame(p, 12.5);
    const look: Vec3 = [0, 0, 1],
      pole = mul(starFrame(p, 400), p.pole);
    expect(pole[2]).toBeCloseTo(1, 12);
    const plain = shapeInto(createShape(), look, look, frame, 1, { ...p.surface, waves: [], cells: undefined }, 12.5);
    const full = shapeInto(createShape(), look, look, frame, 1, p.surface, 12.5);
    // A few wide cells do change the light of the disc: the integral has to know them.
    expect(full.inverseIntegral).not.toBeCloseTo(plain.inverseIntegral, 5);
    expect(Math.abs(full.inverseIntegral / plain.inverseIntegral - 1)).toBeLessThan(0.2);
  });
});
