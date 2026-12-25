// The program's table of bent light, printed for compare.py, and how long it takes here.
import { writeFileSync } from 'node:fs';
import { localEarthRadius } from '../../src/astro/earth.ts';
import { CLEAR_SKY, atmosphereProfile, bandCoefficients } from '../../src/physics/atmosphere.ts';
import * as sunlight from '../../src/physics/sunlight.ts';
import { placePhysics } from '../../src/physics/place.ts';
import { refractionTable } from '../../src/physics/refraction.ts';

const profile = atmosphereProfile(CLEAR_SKY), c = bandCoefficients(CLEAR_SKY), r = localEarthRadius(45);
const timed = (name: string, f: () => unknown) => {
  const times = Array.from({ length: 9 }, () => {
    const t = performance.now();
    f();
    return performance.now() - t;
  });
  console.log(name, 'first', times[0]!.toFixed(1), 'ms, median', times.sort((a, b) => a - b)[4]!.toFixed(1), 'ms');
};
timed('sunlightTable', () => sunlight.sunlightTable(profile, c, r));
timed('refractionTable', () => refractionTable(CLEAR_SKY, r, 0, profile));
timed('placePhysics', () => placePhysics({ latitude: 45, longitude: 0, height: 0 }, 1.7, CLEAR_SKY));
const { depth, dip } = sunlight.sunlightTable(profile, c, r);
writeFileSync(process.argv[2]!, JSON.stringify({
  radiusKm: r, topKm: profile.topKm, dip, angles: sunlight.SUNLIGHT_ANGLES, heights: sunlight.SUNLIGHT_HEIGHTS,
  crowd: sunlight.SUNLIGHT_CROWD, span: sunlight.SUNLIGHT_SPAN, depth: [...depth],
}));
