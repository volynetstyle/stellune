import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationRuntime, createObservationEnvironment } from '../src/runtime/headless.ts';
import { observe } from '../src/observation/pipeline/model.ts';
import { LOCATIONS } from '../src/science/astronomy/observers.ts';
import { PLANET_ASSETS } from '../src/science/planetary/catalog.ts';
import { createAtmosphereOpticalState } from '../src/science/atmosphere/models/state.ts';
import { createPlanetaryResources } from '../src/runtime/planetaryResources.ts';
import type { PlanetAsset, RasterField } from '../src/science/planetary/types.ts';

const epoch = new Date('2026-10-24T14:50:00Z');
const location = LOCATIONS[0]!;
const environment = createObservationEnvironment();

test('headless snapshot preserves exact first-sample results and owns its context', () => {
  const runtime = createObservationRuntime();
  const date = new Date(epoch),
    observer = { ...location };
  const snapshot = runtime.evaluate(date, observer, true, environment);
  assert.deepEqual(
    snapshot.frame,
    observe(epoch, location, true, undefined, environment.atmosphere),
  );
  date.setTime(0);
  observer.latitude = 0;
  assert.equal(snapshot.context.utcUnixMs, epoch.getTime());
  assert.equal(snapshot.context.observer.latitude, location.latitude);
  assert.equal(snapshot.context.instant.scale, 'UTC');
  assert.equal(snapshot.context.referenceFrame, 'HOR-EUS');
  assert.ok(Object.isFrozen(snapshot.context.observer));
  assert.equal(snapshot.accuracy.ephemerisAgeMs, 0);
  assert.ok(snapshot.provenance.datasets.every((value) => /@sha256:[a-f0-9]{64}$/.test(value)));
  assert.ok(!('camera' in snapshot.context) && !('exposure' in snapshot.context));
});

test('physical revisions distinguish sampling age, geometry, environment and same-date assets', () => {
  const runtime = createObservationRuntime();
  const first = runtime.evaluate(epoch, location, true, environment);
  assert.equal(runtime.evaluate(new Date(epoch), { ...location }, true, environment), first);
  const half = runtime.evaluate(new Date(+epoch + 500), location, true, environment);
  assert.equal(half.revisions.ephemerides, first.revisions.ephemerides);
  assert.equal(half.accuracy.ephemerisAgeMs, 500);
  assert.ok(half.revisions.geometry > first.revisions.geometry);
  const next = runtime.evaluate(new Date(+epoch + 1000), location, true, environment);
  assert.equal(next.revisions.ephemerides, first.revisions.ephemerides + 1);
  const haze = createObservationEnvironment({
    atmosphere: createAtmosphereOpticalState({ aerosolOpticalDepth550: 0.2 }),
  });
  const changed = runtime.evaluate(new Date(+epoch + 1000), location, true, haze);
  assert.equal(changed.revisions.ephemerides, next.revisions.ephemerides);
  assert.ok(changed.revisions.environment > next.revisions.environment);
  runtime.setAsset(PLANET_ASSETS['Mars']!);
  const asset = runtime.evaluate(new Date(+epoch + 1000), location, true, haze);
  assert.ok(asset.revisions.resources > changed.revisions.resources);
  assert.ok(asset.revisions.ephemerides > changed.revisions.ephemerides);
  const reversed = runtime.evaluate(epoch, location, true, haze);
  assert.ok(reversed.revisions.ephemerides > asset.revisions.ephemerides);
  assert.equal(reversed.accuracy.ephemerisAgeMs, 0);
});

test('accepted asset provenance is isolated from caller edits and retained in the next snapshot', () => {
  const runtime = createObservationRuntime();
  runtime.evaluate(epoch, location, true, environment);
  const base = PLANET_ASSETS['Mars']!;
  const input = {
    ...base,
    provenance: [{ ...base.provenance[0]!, source: 'test-calibration-v1', sha256: 'a'.repeat(64) }],
  };
  runtime.setAsset(input);
  input.provenance[0]!.source = 'caller-edited-v2';
  const snapshot = runtime.evaluate(epoch, location, true, environment);
  const mars = snapshot.provenance.assets.find((asset) => asset.id === 'Mars')!;
  assert.deepEqual(mars.sources, ['test-calibration-v1']);
  assert.equal(mars.provenance[0]!.sha256, 'a'.repeat(64));
});

test('provider completion invalidates a same-date observation even when coverage falls back', () => {
  const runtime = createObservationRuntime();
  const first = runtime.evaluate(epoch, location, false, environment);
  runtime.setSpice({
    pck: new Map(),
    leaps: {
      utcToTdb() {
        throw new Error('Outside coverage');
      },
    },
    state() {
      throw new Error('Outside coverage');
    },
  });
  const next = runtime.evaluate(epoch, location, false, environment);
  assert.ok(next.revisions.resources > first.revisions.resources);
  assert.ok(next.revisions.ephemerides > first.revisions.ephemerides);
  assert.deepEqual(next.frame, first.frame);
  assert.deepEqual(next.provenance.externalResources, []);
});

test('headless disposal is idempotent and prevents late updates', () => {
  const runtime = createObservationRuntime();
  runtime.evaluate(epoch, location, false, environment);
  runtime.dispose();
  runtime.dispose();
  assert.throws(() => runtime.evaluate(epoch, location, false, environment), /disposed/);
  assert.throws(() => runtime.setAsset(PLANET_ASSETS['Mars']!), /disposed/);
});

function heightField(): RasterField {
  return {
    semantic: 'height',
    unit: 'm',
    width: 2,
    height: 2,
    channels: 1,
    values: [42, 42, 42, 42],
    datum: { name: 'test-sphere', radiusMeters: 3396200 },
    mapping: {
      projection: 'equirectangular',
      latitudeType: 'planetocentric',
      longitudeDirection: 'east',
      centralLongitudeDegrees: 0,
      northFirst: true,
    },
    provenance: { ...PLANET_ASSETS['Mars']!.provenance[0]!, source: 'height-fixture' },
  };
}

test('late physical resources merge with the current accepted asset and update snapshot provenance', async () => {
  const runtime = createObservationRuntime();
  const first = runtime.evaluate(epoch, location, false, environment);
  let finish!: (fields: RasterField[]) => void;
  const resources = createPlanetaryResources((asset) => runtime.setAsset(asset), {
    loadPlanetFields: () =>
      new Promise<RasterField[]>((resolve) => {
        finish = resolve;
      }),
    loadPlanetAppearance: async () => undefined,
  });
  const base = PLANET_ASSETS['Mars']!;
  const pending = resources.loadPlanetAsset(base, new AbortController().signal);
  const replacement: PlanetAsset = {
    ...base,
    provenance: [{ ...base.provenance[0]!, source: 'current-calibration' }],
  };
  resources.setAsset(replacement);
  finish([heightField()]);
  const accepted = await pending;
  assert.equal(accepted!.shape.height!.values[0], 42);
  const snapshot = runtime.evaluate(epoch, location, false, environment);
  const sources = snapshot.provenance.assets.find((asset) => asset.id === 'Mars')!.sources;
  assert.deepEqual(sources, ['current-calibration', 'height-fixture']);
  assert.ok(snapshot.revisions.resources > first.revisions.resources);
});

test('aborted and disposed resource requests never publish a late asset', async () => {
  for (const cancel of ['abort', 'dispose'] as const) {
    let accepted = 0,
      finish!: (fields: RasterField[]) => void;
    const resources = createPlanetaryResources(() => accepted++, {
      loadPlanetFields: () =>
        new Promise<RasterField[]>((resolve) => {
          finish = resolve;
        }),
      loadPlanetAppearance: async () => undefined,
    });
    const request = new AbortController();
    const pending = resources.loadPlanetAsset(PLANET_ASSETS['Mars']!, request.signal);
    if (cancel === 'abort') request.abort();
    else resources.dispose();
    finish([heightField()]);
    assert.equal(await pending, undefined);
    assert.equal(accepted, 0);
  }
});
