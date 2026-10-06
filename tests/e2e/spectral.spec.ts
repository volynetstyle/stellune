import { test, expect } from '../fixtures/stellune';
import { readFile, writeFile } from 'node:fs/promises';
import type { WebGLRenderTarget } from 'three';
import {
  createAtmosphereOpticalState,
  PLANET_RADIUS_KM,
} from '../../src/engine/observation/atmosphere/state';
import { compileOpticalAtmosphere } from '../../src/engine/observation/atmosphere/optical';
import {
  spectralTransmittance,
  transmittanceRay,
} from '../../src/engine/observation/atmosphere/transmittance';
import { observe } from '../../src/engine/observation/model';
import { solarSpectrum } from '../../src/engine/observation/sources';
import { referenceSingleScattering } from '../../src/engine/observation/atmosphere/reference/spectral-rte';
import { spectralSkySample } from '../../src/engine/observation/photometry';
import { spectralDistribution } from '../../src/engine/observation/spectrum';
import { referenceMultipleScattering } from '../../src/engine/observation/atmosphere/reference/multiple-scattering';

test('offline synthetic CAMS import applies reconstructed physics and retains provenance in the scene', async ({
  page,
  stellune,
}) => {
  const text = await readFile('tests/fixtures/atmosphere/cams.synthetic.json', 'utf8');
  await page.route('https://**/*', (route) => route.abort());
  await stellune.open(true);
  await stellune.preset({
    date: '2026-10-06T00:00:00Z',
    location: { name: 'Synthetic fixture', latitude: 50.4, longitude: 30.5, elevation: 0 },
    view: { azimuth: 180, altitude: 30, fov: 60 },
  });
  const before = await page.evaluate(() => window.__stelluneLab!.lighting());
  const applied = await page.evaluate(
    (text) => window.__stelluneLab!.importAtmosphere(text, 'synthetic-cams-00'),
    text,
  );
  expect(applied.state.aerosolOpticalDepth550).toBe(0.2);
  expect(applied.state.aerosolAngstromExponent).toBeCloseTo(1, 10);
  expect(applied.observation.provenance.synthetic).toBe(true);
  await expect
    .poll(() => page.evaluate(() => window.__stelluneLab!.lighting().skyRenders))
    .toBeGreaterThan(before.skyRenders);
  const after = await page.evaluate(() => window.__stelluneLab!.lighting());
  expect(after.extinction550Magnitude).toBeGreaterThan(before.extinction550Magnitude);
  expect(after.atmosphericObservation!.provenance.originalVariables['gtco3']!.unit).toBe('kg m^-2');
  expect(after.reconstructionAssumptions.length).toBeGreaterThan(0);
});

test('GPU multiple-scattering closure agrees with independent float64 angular integration', async ({
  page,
}, testInfo) => {
  await page.route('**/spectral-test', (route) =>
    route.fulfill({ body: '<html><body></body></html>', contentType: 'text/html' }),
  );
  await page.goto('/spectral-test');
  const points = [
    [26, 2],
    [16, 10],
  ] as const;
  const actual = await page.evaluate(async (points) => {
    const threePath = '/node_modules/three/build/three.module.js',
      skyPath = '/src/engine/scene/physicalSky.ts';
    const THREE = await import(threePath),
      { createAtmosphere } = await import(skyPath);
    const renderer = new THREE.WebGLRenderer(),
      sky = createAtmosphere();
    sky.renderColor(renderer);
    const output = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false });
    const material = new THREE.ShaderMaterial({
      uniforms: { source: { value: null }, sampleUv: { value: new THREE.Vector2() } },
      vertexShader: 'void main(){gl_Position=vec4(position,1.0);}',
      fragmentShader:
        'uniform sampler2D source;uniform vec2 sampleUv;void main(){gl_FragColor=texture2D(source,sampleUv);}',
    });
    const geometry = new THREE.PlaneGeometry(2, 2),
      scene = new THREE.Scene();
    scene.add(new THREE.Mesh(geometry, material));
    const samples = points.map(([x, y]) =>
      sky.multiTargets.flatMap((target: WebGLRenderTarget) => {
        material.uniforms['source']!.value = target.texture;
        material.uniforms['sampleUv']!.value.set((x + 0.5) / 32, (y + 0.5) / 32);
        renderer.setRenderTarget(output);
        renderer.render(scene, new THREE.Camera());
        const pixels = new Float32Array(4);
        renderer.readRenderTargetPixels(output, 0, 0, 1, 1, pixels);
        return [...pixels];
      }),
    );
    output.dispose();
    material.dispose();
    geometry.dispose();
    sky.disposeColor();
    sky.mesh.geometry.dispose();
    sky.material.dispose();
    renderer.dispose();
    return samples;
  }, points);
  const atmosphere = compileOpticalAtmosphere(createAtmosphereOpticalState());
  const reports = points.map(([x, y], index) => {
    const q = (x / 31) * 2 - 1,
      cosine = Math.sign(q) * q * q,
      altitudeKm = 100 * (y / 31) ** 2;
    const reference = referenceMultipleScattering(atmosphere, altitudeKm, cosine);
    const relativeErrors = reference.values.map((value, channel) =>
      Math.abs(actual[index]![channel]! / value - 1),
    );
    relativeErrors.forEach((error) => expect(error).toBeLessThan(0.08));
    return { altitudeKm, cosine, gpu: actual[index], reference, relativeErrors };
  });
  const reportPath = testInfo.outputPath('multiple-scattering-closure-error.json');
  await writeFile(reportPath, JSON.stringify(reports, null, 2));
  await testInfo.attach('multiple-scattering-closure-error', {
    path: reportPath,
    contentType: 'application/json',
  });
});

test('12-channel GPU transmission agrees with float64 columns and caches by optical state', async ({
  page,
}, testInfo) => {
  await page.route('**/spectral-test', (route) =>
    route.fulfill({ body: '<html><body></body></html>', contentType: 'text/html' }),
  );
  await page.goto('/spectral-test');
  const points = [
    [0, 0],
    [50, 0],
    [255, 0],
    [220, 4],
    [230, 16],
    [240, 40],
    [160, 63],
  ] as const;
  const actual = await page.evaluate(async (points) => {
    const threePath = '/node_modules/three/build/three.module.js';
    const lutPath = '/src/engine/scene/transmittance.ts';
    const statePath = '/src/engine/observation/atmosphere/state.ts';
    const THREE = await import(threePath);
    const { createTransmittanceLut } = await import(lutPath);
    const { createAtmosphereOpticalState } = await import(statePath);
    const renderer = new THREE.WebGLRenderer();
    const lut = createTransmittanceLut();
    const preserved = new THREE.WebGLRenderTarget(2, 2);
    renderer.setRenderTarget(preserved);
    const rendered = lut.render(renderer),
      restored = renderer.getRenderTarget() === preserved;
    const repeated = lut.render(renderer);
    const samples = points.map(([x, y]) =>
      lut.targets.flatMap((target: WebGLRenderTarget) => {
        // Read half-float textures via a float32 sampling pass for portable WebGL readback.
        const output = new THREE.WebGLRenderTarget(1, 1, {
          type: THREE.FloatType,
          depthBuffer: false,
        });
        const material = new THREE.ShaderMaterial({
          uniforms: {
            source: { value: target.texture },
            sampleUv: { value: new THREE.Vector2((x + 0.5) / 256, (y + 0.5) / 64) },
          },
          vertexShader: 'void main(){gl_Position=vec4(position,1.0);}',
          fragmentShader:
            'uniform sampler2D source;uniform vec2 sampleUv;void main(){gl_FragColor=texture2D(source,sampleUv);}',
        });
        const geometry = new THREE.PlaneGeometry(2, 2),
          scene = new THREE.Scene();
        scene.add(new THREE.Mesh(geometry, material));
        renderer.setRenderTarget(output);
        renderer.render(scene, new THREE.Camera());
        const pixels = new Float32Array(4);
        renderer.readRenderTargetPixels(output, 0, 0, 1, 1, pixels);
        output.dispose();
        geometry.dispose();
        material.dispose();
        return [...pixels];
      }),
    );
    const geometryChange = lut.update(
      createAtmosphereOpticalState({ observerAltitudeKm: 3, aerosolAsymmetry: 0.5 }),
    );
    const opticalChange = lut.update(createAtmosphereOpticalState({ ozoneDobsonUnits: 400 }));
    lut.dispose();
    preserved.dispose();
    renderer.dispose();
    return { samples, rendered, restored, repeated, geometryChange, opticalChange };
  }, points);
  expect(actual.rendered).toBe(true);
  expect(actual.restored).toBe(true);
  expect(actual.repeated).toBe(false);
  expect(actual.geometryChange).toBe(false);
  expect(actual.opticalChange).toBe(true);
  const atmosphere = compileOpticalAtmosphere(createAtmosphereOpticalState());
  let maximumError = 0;
  points.forEach(([x, y], point) => {
    const [r, mu] = transmittanceRay(x / 255, y / 63);
    const expected = spectralTransmittance(atmosphere, r, mu, 16384);
    expected.values.forEach((value, channel) => {
      const error = Math.abs(actual.samples[point]![channel]! - value);
      maximumError = Math.max(maximumError, error);
      expect(error).toBeLessThan(0.002);
    });
  });
  const reportPath = testInfo.outputPath('spectral-transmission-error.json');
  await writeFile(reportPath, JSON.stringify({ maximumError, actual, points }, null, 2));
  await testInfo.attach('spectral-transmission-error', {
    path: reportPath,
    contentType: 'application/json',
  });
});

test('GPU single scattering matches the CPU spectral reference in daytime and twilight', async ({
  page,
}, testInfo) => {
  await page.route('**/spectral-test', (route) =>
    route.fulfill({ body: '<html><body></body></html>', contentType: 'text/html' }),
  );
  await page.goto('/spectral-test');
  const location = { name: 'Reference', latitude: 50.45, longitude: 30.52, elevation: 0 };
  const cases = [60, 10, -3, -6].map((altitude) => ({ altitude, x: 150, y: 100 }));
  const actual = await page.evaluate(
    async ({ cases, location }) => {
      const threePath = '/node_modules/three/build/three.module.js',
        skyPath = '/src/engine/scene/physicalSky.ts',
        modelPath = '/src/engine/observation/model.ts',
        environmentPath = '/src/engine/observation/environment.ts',
        spectrumPath = '/src/engine/observation/spectrum.ts';
      const THREE = await import(threePath);
      const { createAtmosphere } = await import(skyPath);
      const { observe } = await import(modelPath);
      const { createObservationEnvironment } = await import(environmentPath);
      const { spectralDistribution } = await import(spectrumPath);
      const renderer = new THREE.WebGLRenderer();
      const sky = createAtmosphere({ multipleScattering: false });
      const zero = spectralDistribution('W m^-2 sr^-1 nm^-1', Array<number>(12).fill(0));
      sky.setEnvironment(
        createObservationEnvironment({
          naturalSky: { airglow: zero, integratedStarlight: zero, zodiacal: zero },
        }),
      );
      const outputs = cases.map(({ altitude, x, y }) => {
        const frame = observe(new Date('2026-10-06T12:00:00Z'), location, false);
        const solar = frame.radiators[0]!;
        solar.physicalCenter = {
          ...solar.physicalCenter,
          x: 0,
          y: Math.sin((altitude * Math.PI) / 180),
          z: Math.cos((altitude * Math.PI) / 180),
        };
        solar.visibility = 1;
        frame.radiators[1]!.visibility = 0;
        sky.update(frame, true);
        sky.renderColor(renderer);
        return sky.inspectSky(renderer, x, y);
      });
      sky.disposeColor();
      sky.mesh.geometry.dispose();
      sky.material.dispose();
      renderer.dispose();
      return outputs;
    },
    { cases, location },
  );
  const atmosphere = compileOpticalAtmosphere(createAtmosphereOpticalState());
  const frame = observe(new Date('2026-10-06T12:00:00Z'), location, false);
  const reports = cases.map(({ altitude, x, y }, index) => {
    const az = ((x + 0.5) / 256 - 0.5) * 2 * Math.PI;
    const q = ((y + 0.5) / 128) * 2 - 1,
      mu = Math.sign(q) * q * q;
    const view = {
      x: Math.sqrt(1 - mu * mu) * Math.sin(az),
      y: mu,
      z: Math.sqrt(1 - mu * mu) * Math.cos(az),
    };
    const source = {
      direction: {
        x: 0,
        y: Math.sin((altitude * Math.PI) / 180),
        z: Math.cos((altitude * Math.PI) / 180),
      },
      angularRadius: frame.radiators[0]!.geometry.angularRadius,
      spectralIrradiance: solarSpectrum(frame.radiators[0]!.geometry.distanceAu),
      occultation: 1,
    };
    const reference = referenceSingleScattering(atmosphere, [source], view, {
      viewSteps: 1024,
      lightSteps: 4096,
    });
    const expected = spectralSkySample(spectralDistribution(reference.unit, reference.radiance));
    const error = Math.abs(actual[index]![1]! / expected.xyz[1] - 1);
    expect(error).toBeLessThan(0.08);
    return { altitude, gpu: actual[index], reference: expected, relativeYError: error };
  });
  const reportPath = testInfo.outputPath('spectral-single-scattering-error.json');
  await writeFile(reportPath, JSON.stringify(reports, null, 2));
  await testInfo.attach('spectral-single-scattering-error', {
    path: reportPath,
    contentType: 'application/json',
  });
  expect(PLANET_RADIUS_KM).toBe(6371);
});
