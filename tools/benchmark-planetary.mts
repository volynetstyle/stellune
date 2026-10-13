import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { createShape } from '../src/engine/planetary/geometry.ts';
import { solveMultipleScattering } from '../src/engine/planetary/media.ts';
import { compilePlanet, renderPlanet } from '../src/engine/planetary/transport.ts';
import { createSolarIllumination } from '../src/engine/planetary/illumination.ts';
import { fraction } from '../src/engine/planetary/catalog.ts';
import type { RasterField, PlanetSurface } from '../src/engine/planetary/types.ts';

// Compare HEAD modules with the working implementation, sharing dependencies.
// Correctness checks precede timings. This is a synthetic microbenchmark, not FPS.
const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'stellune-planetary-benchmark-'));
const baseline = async (name: string) => {
  const sourcePath = `src/engine/planetary/${name}.ts`;
  const original = execFileSync('git', ['show', `HEAD:${sourcePath}`], {
    cwd: root,
    encoding: 'utf8',
  });
  const source = original.replace(
    /(from\s+['"])(\.\.?\/[^'"]+)(['"])/g,
    (_, prefix: string, specifier: string, suffix: string) =>
      prefix + new URL(specifier, pathToFileURL(join(root, sourcePath))).href + suffix,
  );
  const file = join(temporary, `${name}.mts`);
  await writeFile(file, source);
  return import(pathToFileURL(file).href);
};
function timing(operation: () => number) {
  let checksum = 0;
  for (let i = 0; i < 3; i++) checksum = operation();
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    checksum = operation();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { medianMs: samples[3]!, checksum };
}
try {
  const [geometry, media, transport] = await Promise.all(
    ['geometry', 'media', 'transport'].map(baseline),
  );
  const radii = { radiiMeters: [1000, 1000, 970] as const };
  const values = Array.from(
    { length: 257 * 129 },
    (_, i) => 10 * Math.sin((i % 257) * 0.03) * Math.cos(Math.floor(i / 257) * 0.06),
  );
  const height: RasterField = {
    width: 257,
    height: 129,
    channels: 1,
    semantic: 'height',
    unit: 'm',
    values,
    datum: { name: 'radial', radiusMeters: 1000 },
    mapping: {
      projection: 'equirectangular',
      latitudeType: 'planetocentric',
      longitudeDirection: 'east',
      centralLongitudeDegrees: 0,
      northFirst: true,
    },
    provenance: {
      source: 'Synthetic benchmark',
      url: 'https://example.org/benchmark',
      license: 'CC0',
      attribution: 'Stellune',
      quality: 'approximation',
      assumptions: [],
    },
  };
  const rays = Array.from({ length: 1500 }, (_, i) => ({
    origin: { x: ((i % 50) - 24.5) * 42, y: (Math.floor(i / 50) - 14.5) * 70, z: 2500 },
    direction: { x: 0, y: 0, z: -1 },
  }));
  const comparisons = [];
  for (const [name, field] of [
    ['ellipsoid', undefined],
    ['terrain', height],
    ['constant DEM', { ...height, values: values.map(() => 10) }],
  ] as const) {
    const previous = geometry.createShape(radii, field);
    const current = createShape(radii, field);
    let maxDistanceError = 0;
    for (const ray of rays) {
      const a = previous.intersect(ray),
        b = current.intersect(ray);
      assert.equal(Boolean(a), Boolean(b), `${name}: hit mismatch`);
      if (a && b) maxDistanceError = Math.max(maxDistanceError, Math.abs(a.distance - b.distance));
    }
    assert.ok(maxDistanceError < 1e-5, `${name}: distance error ${maxDistanceError}`);
    const run = (shape: ReturnType<typeof createShape>) => () =>
      rays.reduce((sum, ray) => sum + (shape.intersect(ray)?.distance ?? 0), 0);
    const before = timing(run(previous)),
      after = timing(run(current));
    comparisons.push({
      name,
      before,
      after,
      speedup: before.medianMs / after.medianMs,
      maxDistanceError,
    });
  }
  const problem = [0.7, 0.8, 0.3, 0.6, 5] as const;
  const a = media.solveMultipleScattering(...problem),
    b = solveMultipleScattering(...problem);
  assert.ok(b.every((value, i) => Math.abs(value - a[i]) < 1e-12));
  const before = timing(() => {
    let sum = 0;
    for (let i = 0; i < 100; i++) sum += media.solveMultipleScattering(...problem)[0];
    return sum;
  });
  const after = timing(() => {
    let sum = 0;
    for (let i = 0; i < 100; i++) sum += solveMultipleScattering(...problem)[0]!;
    return sum;
  });
  comparisons.push({
    name: '100 discrete ordinate solves',
    before,
    after,
    speedup: before.medianMs / after.medianMs,
    maxDistanceError: 0,
  });
  const asset: PlanetSurface = {
    id: 'Benchmark',
    kind: 'surface',
    shape: { referenceEllipsoid: { radiiMeters: [1000, 1000, 1000] } },
    reflectance: { bands: fraction(0.3), model: { kind: 'lambert' } },
    provenance: [],
  };
  const light = createSolarIllumination({ x: 0, y: 0, z: 149597870700 }, 8);
  const epoch = { scale: 'TDB' as const, julianDay: 2451545 };
  const observer = { x: 0, y: 0, z: 1e7 };
  const previous = transport.compilePlanet(asset),
    current = compilePlanet(asset);
  const aperture = (planet: ReturnType<typeof compilePlanet>) => () =>
    renderPlanet(planet, observer, light, epoch, 32).spectralIrradiance.values[6]!;
  const oldAperture = timing(aperture(previous)),
    newAperture = timing(aperture(current));
  assert.ok(Math.abs(oldAperture.checksum / newAperture.checksum - 1) < 1e-10);
  comparisons.push({
    name: '32x32 Lambert aperture',
    before: oldAperture,
    after: newAperture,
    speedup: oldAperture.medianMs / newAperture.medianMs,
    maxDistanceError: 0,
  });
  console.log(
    JSON.stringify(
      {
        node: process.version,
        baseline: execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim(),
        warmup: 3,
        repeats: 7,
        comparisons,
      },
      null,
      2,
    ),
  );
} finally {
  if (
    dirname(resolve(temporary)) !== resolve(tmpdir()) ||
    !basename(temporary).startsWith('stellune-planetary-benchmark-')
  )
    throw new Error('Unexpected temporary directory.');
  await rm(temporary, { recursive: true, force: true });
}
