import { test, expect } from '../fixtures/stellune.ts';

test('planetary updates reuse paused geometry and refresh every render input', async ({ page }) => {
  await page.goto('/tools/testing/projection.html');
  const result = await page.evaluate(async () => {
    const bodyUrl = '/src/rendering/planetary/planetaryBodies.ts';
    const observationUrl = '/src/runtime/simulation/sampler.ts';
    const disposeUrl = '/src/adapters/three/dispose.ts';
    const { createPlanetaryBody } = (await import(
      bodyUrl
    )) as typeof import('../../src/rendering/planetary/planetaryBodies.ts');
    const { createObservationSampler } = (await import(
      observationUrl
    )) as typeof import('../../src/runtime/simulation/sampler.ts');
    const { disposeObjectTree } = (await import(
      disposeUrl
    )) as typeof import('../../src/adapters/three/dispose.ts');
    const THREE = window.__stelluneProjectionModules!.three;
    const sample = createObservationSampler();
    const location = { name: 'Kyiv', latitude: 50.45, longitude: 30.523, elevation: 179 };
    let radiator = sample(new Date('2026-10-24T20:00:00Z'), location, true).radiators.find(
      (r) => r.geometry.id === 'Mars',
    )!;
    const body = createPlanetaryBody(radiator);
    const basis = body.disk.material.uniforms['bodyRight']!.value as InstanceType<
      typeof THREE.Vector3
    >;
    const copy = basis.copy;
    let writes = 0;
    basis.copy = function (value) {
      writes++;
      return copy.call(this, value);
    };
    const camera = new THREE.PerspectiveCamera(90, 1.6, 0.1, 12000);
    camera.updateMatrixWorld();
    const updates: number[] = [];
    const check = (height = 200, atmosphere = true) => {
      body.update(radiator, camera, height, atmosphere);
      updates.push(writes);
      const fresh = createPlanetaryBody(radiator);
      fresh.group.visible = body.group.visible;
      fresh.update(radiator, camera, height, atmosphere);
      const fields = [
        'bodyRight',
        'bodyUp',
        'bodyDirection',
        'bodyAngularRadius',
        'verticalScale',
        'resolved',
        'gpuFluxScale',
      ];
      const equal = fields.every((name) => {
        const a =
          body.disk.material.uniforms[name]?.value ?? body.point.material.uniforms[name]?.value;
        const b =
          fresh.disk.material.uniforms[name]?.value ?? fresh.point.material.uniforms[name]?.value;
        return a?.isVector3 ? a.equals(b) : a === b;
      });
      disposeObjectTree(fresh.group);
      if (!equal) throw new Error('Cached planetary presentation differs from fresh state');
    };
    try {
      check();
      for (let i = 0; i < 1000; i++) body.update(radiator, camera, 200, true);
      const pausedWrites = writes;
      camera.fov = 80;
      check();
      camera.aspect = 0.6;
      check();
      camera.userData['projection'] = 'stereographic';
      check();
      camera.rotateY(0.1);
      camera.updateMatrixWorld();
      check();
      check(300);
      check(300, false);
      body.group.visible = false;
      check(300, false);
      radiator = sample(new Date('2026-10-24T21:00:00Z'), location, true).radiators.find(
        (r) => r.geometry.id === 'Mars',
      )!;
      check(300, false);
      const asset = { ...radiator.planet!.asset };
      radiator.planet = { ...radiator.planet!, asset };
      check(300, false);
      return { pausedWrites, updates };
    } finally {
      disposeObjectTree(body.group);
    }
  });
  expect(result.pausedWrites).toBe(1);
  expect(result.updates).toEqual(Array.from({ length: result.updates.length }, (_, i) => i + 1));
});

test('cached exposure and terrain transport match fresh evaluation after every input change', async ({
  page,
}) => {
  await page.goto('/tools/testing/projection.html');
  const result = await page.evaluate(async () => {
    const urls = {
      exposure: '/src/runtime/scene/exposure.ts',
      transport: '/src/runtime/simulation/sourceTransmission.ts',
      observation: '/src/runtime/simulation/sampler.ts',
      environment: '/src/observation/environment/state.ts',
    };
    const { createExposure } = (await import(
      urls.exposure
    )) as typeof import('../../src/runtime/scene/exposure.ts');
    const { createSourceTransmission } = (await import(
      urls.transport
    )) as typeof import('../../src/runtime/simulation/sourceTransmission.ts');
    const { createObservationSampler } = (await import(
      urls.observation
    )) as typeof import('../../src/runtime/simulation/sampler.ts');
    const { createObservationEnvironment } = (await import(
      urls.environment
    )) as typeof import('../../src/observation/environment/state.ts');
    const THREE = window.__stelluneProjectionModules!.three;
    let frame = createObservationSampler()(
      new Date('2026-06-21T10:00:00Z'),
      { name: 'Kyiv', latitude: 50.45, longitude: 30.523, elevation: 179 },
      true,
    );
    let environment = createObservationEnvironment();
    let bias = 0;
    const layers = {
      atmosphere: true,
      landscape: true,
      labels: true,
      grid: false,
      constellations: false,
      milkyWay: false,
    };
    const camera = new THREE.PerspectiveCamera(4, 1.6, 0.1, 12000);
    camera.lookAt(new THREE.Vector3().copy(frame.radiators[0]!.direction));
    camera.updateMatrixWorld();
    const landscape = new THREE.Group();
    const direct = new THREE.Vector3();
    landscape.userData['terrainMaterial'] = new THREE.ShaderMaterial({
      uniforms: { skyMeter: { value: null }, directIrradiance: { value: direct } },
    });
    const texture = new THREE.Texture();
    const transmission = createSourceTransmission(environment, frame.radiators.length);
    const context = {
      camera,
      transmission,
      landscape,
      get frame() {
        return frame;
      },
      get layers() {
        return layers;
      },
      get exposureBias() {
        return bias;
      },
    };
    const cached = createExposure(context);
    const comparisons: { cached: number[]; fresh: number[]; dt: number }[] = [];
    const check = () => {
      cached.update(0.03);
      cached.updateTerrain(texture);
      const actual = [
        cached.prepared.desiredExposure,
        cached.prepared.sourceGazeRadiance,
        ...direct.toArray(),
      ];
      const fresh = createExposure({
        ...context,
        transmission: createSourceTransmission(environment, frame.radiators.length),
      });
      fresh.update(0.03);
      fresh.updateTerrain(texture);
      comparisons.push({
        cached: actual,
        fresh: [
          fresh.prepared.desiredExposure,
          fresh.prepared.sourceGazeRadiance,
          ...direct.toArray(),
        ],
        dt: cached.prepared.dt,
      });
    };
    check();
    const first = cached.evaluations;
    for (let i = 0; i < 1000; i++) {
      cached.update(i / 1000);
      cached.updateTerrain(texture);
    }
    const repeated = cached.evaluations;
    const lastDt = cached.prepared.dt;
    bias = 2;
    check();
    environment = createObservationEnvironment({ clouds: { opticalDepth: 0.4 } });
    transmission.setEnvironment(environment);
    check();
    layers.atmosphere = false;
    check();
    layers.landscape = false;
    check();
    layers.atmosphere = true;
    check();
    camera.fov = 20;
    check();
    camera.aspect = 0.6;
    check();
    camera.userData['projection'] = 'stereographic';
    check();
    camera.rotateY(0.3);
    camera.updateMatrixWorld();
    check();
    frame = createObservationSampler()(new Date('2026-06-21T11:00:00Z'), frame.location, true);
    transmission.invalidate(frame.radiators.length);
    check();
    texture.dispose();
    (landscape.userData['terrainMaterial'] as InstanceType<typeof THREE.ShaderMaterial>).dispose();
    return { comparisons, first, repeated, lastDt };
  });
  expect(result.first).toBe(1);
  expect(result.repeated).toBe(1);
  expect(result.lastDt).toBe(0.999);
  for (const value of result.comparisons) {
    expect(value.cached).toEqual(value.fresh);
    expect(value.dt).toBe(0.03);
    expect(value.cached.every(Number.isFinite)).toBe(true);
  }
});

test('paused scene caches transport and invalidates same-date changes while retaining the public API', async ({
  page,
}) => {
  await page.goto('/tools/testing/projection.html');
  const result = await page.evaluate(async () => {
    const sceneUrl = '/src/runtime/createStellariumScene.ts';
    const environmentUrl = '/src/observation/environment/state.ts';
    const { createStellariumScene } = (await import(
      sceneUrl
    )) as typeof import('../../src/runtime/createStellariumScene.ts');
    const { createObservationEnvironment } = (await import(
      environmentUrl
    )) as typeof import('../../src/observation/environment/state.ts');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:320px;height:200px';
    document.body.append(canvas);
    const errors: string[] = [];
    let snapshot: import('../../src/runtime/api.ts').SceneSnapshot | undefined;
    const date = new Date('2026-06-21T10:00:00Z');
    const scene = createStellariumScene(canvas, {
      initialDate: date,
      onSnapshot(value) {
        snapshot = value;
      },
      onError(message) {
        errors.push(message);
      },
    });
    scene.setTimeScale(0);
    const frames = async (count: number) => {
      for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
    };
    try {
      const start = performance.now();
      while (canvas.dataset['psfReady'] !== 'true') {
        if (performance.now() - start > 15000 || errors.length)
          throw new Error(errors.join() || 'Scene did not start');
        await frames(1);
      }
      while (canvas.dataset['layersReady'] !== 'true') await frames(1);
      await frames(5);
      const before = scene.performanceDiagnostics();
      await frames(30);
      const paused = scene.performanceDiagnostics();
      scene.setDate(date);
      await frames(3);
      const dateChanged = scene.performanceDiagnostics();
      scene.setEnvironment(createObservationEnvironment({ clouds: { opticalDepth: 0.4 } }));
      await frames(3);
      const environmentChanged = scene.performanceDiagnostics();
      scene.setLocation({ name: 'Mountain', latitude: 50.45, longitude: 30.523, elevation: 4000 });
      await frames(3);
      const locationChanged = scene.performanceDiagnostics();
      scene.setLocale('uk');
      scene.setLayers({ atmosphere: false, landscape: false });
      const sun = snapshot!.bodies.find((body) => body.id === 'Sun')!;
      scene.setView(sun.azimuth, sun.altitude, 15);
      await frames(3);
      const rect = canvas.getBoundingClientRect();
      const click = (x: number, y: number) => {
        const event = { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y };
        canvas.dispatchEvent(new PointerEvent('pointerdown', event));
        canvas.dispatchEvent(new PointerEvent('pointerup', event));
      };
      click(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const pickedBody = snapshot!.selected?.id;
      scene.selectObject(null);
      click(rect.left + rect.width / 2 + 90, rect.top + rect.height / 2 - 20);
      const pickedLabel = snapshot!.selected?.id;
      scene.selectObject('Moon');
      scene.setProjection('stereographic');
      scene.setView(180, 30, 185);
      await frames(20);
      return {
        before,
        paused,
        dateChanged,
        environmentChanged,
        locationChanged,
        date: snapshot!.date.toISOString(),
        selected: snapshot!.selected?.id,
        projection: snapshot!.projection,
        localeError: errors,
        layersReady: canvas.dataset['layersReady'],
        pickedBody,
        pickedLabel,
      };
    } finally {
      scene.dispose();
      scene.dispose();
      canvas.remove();
    }
  });
  expect(result.paused.transport).toEqual(result.before.transport);
  expect(result.before.transport.integrations).toBeGreaterThan(0);
  expect(result.dateChanged.transport.integrations).toBeGreaterThan(
    result.paused.transport.integrations,
  );
  expect(result.environmentChanged.transport.integrations).toBeGreaterThan(
    result.dateChanged.transport.integrations,
  );
  expect(result.locationChanged.transport.integrations).toBeGreaterThan(
    result.environmentChanged.transport.integrations,
  );
  expect(result.date).toBe('2026-06-21T10:00:00.000Z');
  expect(result.selected).toBe('Moon');
  expect(result.pickedBody).toBe('Sun');
  expect(result.pickedLabel).toBe('Sun');
  expect(result.projection).toBe('stereographic');
  expect(result.layersReady).toBe('true');
  expect(result.localeError).toEqual([]);
});
