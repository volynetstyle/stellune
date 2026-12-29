// Run on both revisions in fresh processes. Each case has its own warmup and observable checksum.
import { loadEphemeris } from '../tests/helpers.ts';
import { lookAgain } from '../src/app/objects/again.ts';
import { observeSky, starDirection } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { CLEAR_SKY } from '../src/physics/atmosphere.ts';
import { refractionTable } from '../src/physics/refraction.ts';
import { createLighting, updateLighting } from '../src/render/state.ts';

const epoch = Date.UTC(2026, 7, 12, 21, 30);
const site = { latitude: 50.45, longitude: 30.52, height: 179 };
const ephemeris = loadEphemeris();
await ephemeris.prepare(instant(epoch).tdbSec);
const sky = observeSky(ephemeris, site, epoch);
const lookup = refractionTable(CLEAR_SKY, 6371, 0.18);
const map = {
  width: 256,
  height: 128,
  luminance: Float32Array.from({ length: 256 * 128 }, (_, i) => 0.8 + (i % 100) / 250),
};
const light = createLighting();

function measure(name: string, iterations: number, run: (i: number) => number) {
  const samples: number[] = [];
  let checksum = 0;
  for (let round = -3; round < 11; round++) {
    const start = performance.now();
    let sum = 0;
    for (let i = 0; i < iterations; i++) sum += run(i);
    const us = ((performance.now() - start) * 1000) / iterations;
    if (round >= 0) samples.push(us);
    if (!Number.isFinite(sum) || (round > -3 && sum !== checksum)) throw Error(name + ' changed result');
    checksum = sum;
  }
  samples.sort((a, b) => a - b);
  console.log(name, 'µs median', samples[5]!.toFixed(4), 'p90', samples[9]!.toFixed(4), 'checksum', checksum);
}

measure('observeSky', 1500, (i) => {
  const s = observeSky(ephemeris, site, epoch + i * 1000);
  return s.moon.direction[2] + s.planets[i % 7]!.magnitude;
});
measure('starDirection', 100000, (i) => starDirection(sky, sky.planets[i % 7]!.direction, sky.beta, 1e-7)[0]);
measure('apparentOf', 40000, (i) => lookup.apparentOf((i % 1000) * 0.0015));
// Jupiter through a spring day, when it is asked from morning to evening.
const morning = Date.UTC(2026, 2, 10, 6);
measure('lookAgain', 60, (i) => {
  const now = morning + i * 600_000,
    again = lookAgain((t) => observeSky(ephemeris, site, t).planets[3]!.direction[2], site, now);
  return typeof again === 'object' ? again.from - morning : 0;
});
const phases = Array.from({ length: 48 }, (_, i) => observeSky(ephemeris, site, epoch + i * 12 * 3600000));
measure('lighting with lunar integration', 48, (i) => updateLighting(light, phases[i]!, map).moonPhotometry!.kSun[6]!);
