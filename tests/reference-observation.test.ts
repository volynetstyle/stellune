import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObservationRuntime, createObservationEnvironment } from '../src/runtime/headless.ts';
import { createAtmosphereOpticalState } from '../src/science/atmosphere/models/state.ts';
import { SpkKernel, SpiceEphemeris, LeapSeconds, parsePck } from '../src/adapters/spice/kernel.ts';
import type {
  BodyPosition,
  BodyPhysicalGeometry,
  ObserverLocation,
} from '../src/science/astronomy/ephemeris.ts';

const baseline = JSON.parse(
  readFileSync(
    new URL('../research/baselines/observations-before-migration.json', import.meta.url),
    'utf8',
  ),
) as {
  cases: {
    id: string;
    date: string;
    location: ObserverLocation;
    atmosphere: boolean;
    bodies: (BodyPosition & { physical?: BodyPhysicalGeometry })[];
    solarVisibility: number;
  }[];
};
let precision: SpiceEphemeris | undefined;
function kernels() {
  if (precision) return precision;
  const read = (name: string) =>
    readFileSync(new URL(`../public/planetary/kernels/${name}`, import.meta.url));
  const spk = read('de432s.bsp');
  return (precision = new SpiceEphemeris(
    [new SpkKernel(spk.buffer.slice(spk.byteOffset, spk.byteOffset + spk.byteLength))],
    parsePck(read('pck00011.tpc').toString('utf8')),
    new LeapSeconds(read('naif0012.tls').toString('utf8')),
  ));
}

/** Original snapshots came from Chromium; allow only cross-engine float64/libm roundoff. */
function equivalent(actual: unknown, expected: unknown, path: string) {
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', path);
    assert.ok(
      Math.abs((actual as number) - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
      path,
    );
  } else if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', path);
    assert.deepEqual(Object.keys(actual), Object.keys(expected), path);
    for (const key of Object.keys(expected))
      equivalent(
        (actual as Record<string, unknown>)[key],
        (expected as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
  } else assert.equal(actual, expected, path);
}

for (const fixture of baseline.cases)
  test(`pre-migration numerical observation: ${fixture.id}`, () => {
    const runtime = createObservationRuntime();
    if (fixture.bodies.some((body) => body.physical?.provider === 'NAIF SPK/PCK/LSK'))
      runtime.setSpice(kernels());
    const environment = createObservationEnvironment({
      atmosphere: createAtmosphereOpticalState({
        observerAltitudeKm: Math.max(0, Math.min(100, fixture.location.elevation / 1000)),
      }),
    });
    const { frame } = runtime.evaluate(
      new Date(fixture.date),
      fixture.location,
      fixture.atmosphere,
      environment,
    );
    equivalent(
      frame.radiators.map((radiator) => radiator.geometry),
      fixture.bodies,
      fixture.id,
    );
    assert.equal(frame.solarVisibility, fixture.solarVisibility);
    runtime.dispose();
  });
