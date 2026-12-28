import { expect, it } from 'vitest';
import { atmosphereProfile, CLEAR_SKY, constituentAt, temperatureAt } from '../src/physics/atmosphere.ts';
import { measuredAir, seaLevelPressure, seaLevelTemperature } from '../src/physics/measuredAir.ts';

/** Heights of Greenwich, Lviv, Teide, Quito and the highest field of the panel, km. */
const HEIGHTS = [0, 0.046, 0.2965, 2.39, 2.85, 8];

it('gives back the temperature and the pressure that were measured at a height', () => {
  for (const z of HEIGHTS)
    for (const [temperature, pressure] of [
      [288.15, 90_000],
      [261, 70_000],
      [303, 101_000],
    ] as const) {
      const warm = { ...CLEAR_SKY, temperature: seaLevelTemperature(temperature, z) };
      expect(temperatureAt(z, warm)).toBeCloseTo(temperature, 9);
      const settings = { ...warm, pressure: seaLevelPressure(pressure, z, warm) };
      expect(atmosphereProfile(settings).pressureAt(z) / pressure).toBeCloseTo(1, 6);
    }
});

it('puts the measured aerosol above the height it was measured at', () => {
  /** Optical depth above a height of what the renderer integrates. */
  const above = (settings: typeof CLEAR_SKY, from: number) => {
    const profile = atmosphereProfile(settings),
      step = 0.005;
    let depth = 0;
    for (let z = from + step / 2; z < 40; z += step) depth += constituentAt(profile, z, 1) * step;
    return depth;
  };
  for (const [heightKm, depth] of [
    [0, 0.07],
    [0.18, 0.22],
    [0.6, 0.4],
    [2.5, 0.05],
  ] as const) {
    const settings = measuredAir(heightKm, { aerosol: { heightKm, depth } });
    // The setting goes by hundredths at sea level, and the table is linear between its samples.
    expect(Math.abs(above(settings, heightKm) - depth)).toBeLessThan(0.008);
  }
});

it('keeps the standard of what is not measured, and stays where the model holds', () => {
  expect(measuredAir(0.2, {})).toEqual(CLEAR_SKY);
  expect(measuredAir(0, { ozone: 274.81 })).toEqual({ ...CLEAR_SKY, ozone: 275 });
  expect(measuredAir(0, { aerosol: { heightKm: 0, depth: 4 } }).aerosolDepth).toBe(0.6);
  // Cleaner than the background alone.
  expect(measuredAir(0, { aerosol: { heightKm: 0, depth: 0.01 } }).aerosolDepth).toBe(0);
  // From a mountain the haze of the plain is below.
  const haze = measuredAir(2.39, { aerosol: { heightKm: 0.18, depth: 0.32 } });
  expect(haze.aerosolDepth * Math.exp(-2.39 / 1.2)).toBeLessThan(0.06);
});
