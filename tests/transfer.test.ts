import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { tolerance } from '../spec/semantics.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG } from '../src/astro/vec.ts';
import { atmosphereProfile, bandCoefficients, CLEAR_SKY, PROFILE_SAMPLES } from '../src/physics/atmosphere.ts';
import { refractionTable, REFRACTION_REFERENCE_BAND as REF } from '../src/physics/refraction.ts';
import { lunarReflectance } from '../src/physics/moon.ts';
import {
  AIR_REFRACTIVITY,
  BAND_CENTRE_NM,
  BAND_WIDTH_NM,
  CIE_Y,
  SOLAR_IRRADIANCE,
} from '../src/physics/spectralData.ts';
import { createLighting, updateLighting } from '../src/render/state.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const fixture = (name: string) => JSON.parse(readFileSync(projectPath('tests/fixtures/' + name + '.json'), 'utf8'));

it('compares topocentric lunar irradiance with NIST at Whipple on 2012-11-30', async () => {
  const { utc, site, samples } = fixture('whipple');
  const t = Date.parse(utc),
    eph = loadEphemeris();
  await eph.prepare(instant(t).tdbSec);
  const sky = observeSky(eph, site, t);
  // The surface map affects resolved shading only. The total flux comes from the ROLO fit.
  const { moon } = updateLighting(createLighting(), sky, { width: 1, height: 1, luminance: Float32Array.of(1) });
  const relative = Array.from(moon.irradiance, (flux, b) => (flux * 1e6) / SOLAR_IRRADIANCE[b]!);
  expect(samples).toHaveLength(7);
  const errors: number[] = [];
  for (const [nm, measured, uncertainty, solar] of samples) {
    // Interpolate the smoother lunar/solar ratio, then restore ETR at the instrument resolution.
    const x = (nm - BAND_CENTRE_NM[0]!) / BAND_WIDTH_NM,
      i = Math.floor(x);
    const predicted = solar * (relative[i]! + (relative[i + 1]! - relative[i]!) * (x - i));
    const residual = predicted / measured - 1;
    errors.push(residual);
    console.log(
      nm,
      'nm, u(%)',
      uncertainty,
      'predicted / measured',
      predicted.toFixed(4),
      measured,
      'residual %',
      (100 * residual).toFixed(3),
    );
    expect(Math.abs(residual)).toBeLessThan(tolerance('moon.spectrum'));
  }
  console.log('Moon relative bias', errors.reduce((a, b) => a + b) / errors.length);
});

it('compares lunar disk reflectance with air-LUSI over four waxing phases (2022)', () => {
  const { nights }: { nights: [string, number, number, number, number, number, number[], number[]][] } =
    fixture('airlusi');
  expect(nights).toHaveLength(4);
  // What the eye sees of the Moon: ȳ × the solar spectrum. SI_SCALE was taken from these four nights,
  // so this pins the scale and bounds its phase dependence; Whipple above is the independent check.
  const weight = CIE_Y.map((y, b) => y * SOLAR_IRRADIANCE[b]!),
    total = weight.reduce((a, b) => a + b);
  let worstBand = 0;
  for (const [utc, phase, solarLon, , observerLon, observerLat, measured] of nights) {
    const model = lunarReflectance(Math.abs(phase) * DEG, solarLon * DEG, observerLat, observerLon);
    const bands = model.map((a, b) => a / measured[b]! - 1);
    const photopic = bands.reduce((s, r, b) => s + weight[b]! * (1 + r), 0) / total - 1;
    worstBand = Math.max(worstBand, ...bands.map(Math.abs));
    console.log(
      utc,
      'phase',
      phase,
      'photopic residual %',
      (100 * photopic).toFixed(2),
      'bands %',
      bands.map((r) => (100 * r).toFixed(1)).join(' '),
    );
    expect(Math.abs(photopic)).toBeLessThan(tolerance('moon.airlusi'));
  }
  console.log('air-LUSI worst band residual', worstBand);
  expect(worstBand).toBeLessThan(tolerance('moon.airlusi', 'band'));
});

it('predicts the measured Paranal extinction curve from the default aerosol and the measured air and ozone', () => {
  const { site, rows }: { site: { height: number }; rows: [number, number, number][] } = fixture('paranal-extinction');
  const h = site.height / 1000,
    MAG = 2.5 / Math.LN10;
  // Patat et al. (2011), Sect. 6: 743.6 hPa mean pressure and 258 DU over the campaign. The aerosol is CLEAR_SKY's,
  // not fitted: what of the boundary layer, the free troposphere (OPAC) and the stratosphere lies above the site.
  const standard = atmosphereProfile(CLEAR_SKY);
  const pressure = (CLEAR_SKY.pressure * 743.6) / ((1013.25 * standard.pressureAt(h)) / standard.pressureAt(0));
  const settings = { ...CLEAR_SKY, pressure, ozone: 258 };
  const { table, topKm } = atmosphereProfile(settings),
    c = bandCoefficients(settings);
  const sample = (z: number, k: number) => {
    const x = Math.sqrt(z / topKm) * (PROFILE_SAMPLES - 1),
      i = Math.min(Math.floor(x), PROFILE_SAMPLES - 2),
      f = x - i;
    return table[4 * i + k]! * (1 - f) + table[4 * (i + 1) + k]! * f;
  };
  const column = [0, 0, 0],
    dz = 0.002;
  for (let z = h + dz / 2; z < topKm; z += dz) for (let k = 0; k < 3; k++) column[k]! += sample(z, k) * dz;
  let worst = 0;
  for (let b = 0; BAND_CENTRE_NM[b]! * 10 <= rows.at(-1)![0]; b++) {
    const angstrom = BAND_CENTRE_NM[b]! * 10,
      j = Math.max(
        1,
        rows.findIndex((r) => r[0] >= angstrom),
      );
    const [x0, k0] = rows[j - 1]!,
      [x1, k1] = rows[j]!;
    const measured = k0 + ((k1 - k0) * (angstrom - x0)) / (x1 - x0);
    const predicted = MAG * (c.rayleigh[b]! * column[0]! + c.aerosol[b]! * column[1]! + c.ozone[b]! * column[2]!);
    worst = Math.max(worst, Math.abs(predicted - measured));
    console.log(BAND_CENTRE_NM[b], 'nm  k model', predicted.toFixed(4), 'measured', measured.toFixed(4));
  }
  console.log(
    'Paranal extinction, worst |Δk| mag/airmass',
    worst,
    'aerosol τ(550) above the site',
    column[1],
    'measured',
    (0.013 * 0.55 ** -1.38) / MAG,
  );
  expect(worst).toBeLessThan(tolerance('extinction.paranal'));
});

it('checks dry-air refraction and its dispersion against independent altitude quadrature', () => {
  const rows: [number, number, number, number][] = fixture('transfer').refraction;
  expect(rows).toHaveLength(147);
  let reference = 0,
    inverse = 0,
    dispersion = 0;
  for (const height of [0, 0.18, 2.635, 5]) {
    const table = refractionTable(CLEAR_SKY, 6371, height);
    for (const [h, degrees, band, arcsec] of rows) {
      if (h !== height) continue;
      const apparent = degrees * DEG,
        scale = 3600 / DEG;
      const predicted = (table.at(apparent) * scale * AIR_REFRACTIVITY[band]!) / AIR_REFRACTIVITY[REF]!;
      const delta = Math.abs(predicted - arcsec);
      if (band === REF) {
        reference = Math.max(reference, delta);
        inverse = Math.max(inverse, Math.abs(table.apparentOf(apparent - arcsec / scale) - apparent) * scale);
      } else dispersion = Math.max(dispersion, delta);
    }
  }
  console.log('Dry refraction, maximum arcsec', { reference, inverse, dispersion });
  expect(reference).toBeLessThan(tolerance('refraction.ray'));
  expect(inverse).toBeLessThan(tolerance('refraction.ray'));
  expect(dispersion).toBeLessThan(tolerance('refraction.ray', 'dispersion'));
});
