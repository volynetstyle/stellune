import { test, expect } from '../fixtures/stellune.ts';

test('zooming out cancels a pending detail upgrade', async ({ page, stellune }) => {
  let unblock = () => {},
    started = false,
    aborted = false;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route('**/planetary/textures/jupiter-1024.jpg', async (route) => {
    started = true;
    await gate;
    await route.continue().catch(() => {});
  });
  page.on('requestfailed', (request) => {
    if (request.url().endsWith('jupiter-1024.jpg')) aborted = true;
  });
  try {
    await stellune.open(true);
    await stellune.preset({
      date: '2025-09-15T00:00:00Z',
      location: { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 },
      view: { azimuth: 180, altitude: 30, fov: 64 },
      layers: { atmosphere: false, landscape: false },
    });
    await page.evaluate(() => {
      const snapshot = window.__stelluneLab!.snapshot()!,
        body = snapshot.bodies.find((body) => body.id === 'Jupiter')!;
      const height = document.querySelector<HTMLCanvasElement>('#sky-viewport')!.height;
      window.__stelluneLab!.setPreset({
        date: '2025-09-15T00:00:00Z',
        location: snapshot.location,
        view: {
          azimuth: body.azimuth,
          altitude: body.altitude,
          fov: (2 * Math.atan((body.angularRadius * height) / 160) * 180) / Math.PI,
        },
      });
    });
    await expect.poll(() => started).toBe(true);
    await page.evaluate(() => {
      const snapshot = window.__stelluneLab!.snapshot()!;
      window.__stelluneLab!.setPreset({
        date: '2025-09-15T00:00:00Z',
        location: snapshot.location,
        view: { azimuth: snapshot.azimuth, altitude: snapshot.altitude, fov: 64 },
      });
    });
    await expect.poll(() => aborted).toBe(true);
  } finally {
    unblock();
  }
});

test('planet maps load progressively for the visible body and are reused on return', async ({
  page,
  stellune,
}, testInfo) => {
  const requested: string[] = [],
    completed: string[] = [];
  let active = 0,
    peak = 0;
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith('/planetary/')) return;
    requested.push(path);
    if (path.startsWith('/planetary/textures/')) {
      active++;
      peak = Math.max(peak, active);
    }
  });
  page.on('requestfinished', (request) => {
    const path = new URL(request.url()).pathname;
    completed.push(path);
    if (path.startsWith('/planetary/textures/')) active--;
  });
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).pathname.startsWith('/planetary/textures/')) active--;
  });
  await stellune.open(true);
  const location = { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 };
  await stellune.preset({
    date: '2025-09-15T00:00:00Z',
    location,
    view: { azimuth: 180, altitude: 30, fov: 64 },
    layers: {
      atmosphere: false,
      landscape: false,
      labels: false,
      constellations: false,
      milkyWay: false,
    },
    optics: 'telescope',
  });
  expect(requested).toEqual([]);
  const pointAt = async (radius: number) =>
    page.evaluate(
      ({ radius, location }) => {
        const body = window
          .__stelluneLab!.snapshot()!
          .bodies.find((body) => body.id === 'Jupiter')!;
        const height = document.querySelector<HTMLCanvasElement>('#sky-viewport')!.height;
        window.__stelluneLab!.setPreset({
          date: '2025-09-15T00:00:00Z',
          location,
          view: {
            azimuth: body.azimuth,
            altitude: body.altitude,
            fov: (2 * Math.atan((body.angularRadius * height) / (2 * radius)) * 180) / Math.PI,
          },
          optics: 'telescope',
        });
      },
      { radius, location },
    );
  await pointAt(12);
  await expect.poll(() => completed).toContain('/planetary/textures/jupiter-256.jpg');
  expect(requested.some((path) => /1024|2048|kernels/.test(path))).toBe(false);
  await pointAt(80);
  await expect.poll(() => completed).toContain('/planetary/textures/jupiter-1024.jpg');
  expect(requested).not.toContain('/planetary/textures/jupiter-2048.jpg');
  await pointAt(220);
  await expect.poll(() => completed).toContain('/planetary/textures/jupiter-2048.jpg');
  await page.waitForTimeout(800);
  const path = testInfo.outputPath('jupiter-textured.png');
  await page.locator('#sky-viewport').screenshot({ path });
  await testInfo.attach('jupiter-textured', { path, contentType: 'image/png' });
  await pointAt(12);
  await pointAt(220);
  await page.waitForTimeout(500);
  expect(requested.filter((path) => path.startsWith('/planetary/textures/'))).toEqual([
    '/planetary/textures/jupiter-256.jpg',
    '/planetary/textures/jupiter-1024.jpg',
    '/planetary/textures/jupiter-2048.jpg',
  ]);
  expect(requested).not.toContain('/planetary/Moon.json');
  expect(peak).toBeLessThanOrEqual(2);
});

test('observer-relative occultation preserves the radiance of planets above the horizon', async ({
  page,
  stellune,
}) => {
  await stellune.open(true);
  const results = await page.evaluate(async () => {
    const threeUrl = '/node_modules/.vite/deps/three.js',
      observationUrl = '/src/runtime/simulation/sampler.ts',
      bodyUrl = '/src/rendering/planetary/planetaryBodies.ts',
      sourcesUrl = '/src/science/radiometry/sources.ts';
    const THREE = await import(threeUrl),
      { createObservationSampler } = await import(observationUrl),
      { createPlanetaryBody } = await import(bodyUrl),
      { solarSpectrum } = await import(sourcesUrl);
    const frame = createObservationSampler()(
      new Date('2025-09-15T00:00:00Z'),
      { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 },
      false,
    );
    const renderer = new THREE.WebGLRenderer();
    renderer.setSize(64, 64);
    try {
      return ['Saturn', 'Neptune'].map((name) => {
        const r = frame.radiators.find((r: { geometry: { id: string } }) => r.geometry.id === name);
        const camera = new THREE.PerspectiveCamera(0.01, 1, 0.1, 2000);
        camera.lookAt(r.direction.x, r.direction.y, r.direction.z);
        camera.updateMatrixWorld();
        const fields = [r, { ...r, occluders: [] }].map((state) => {
          const body = createPlanetaryBody(state);
          body.update(state, camera, 256, false);
          body.render(renderer);
          const field = body.inspect(renderer);
          body.disk.material.dispose();
          body.disk.geometry.dispose();
          body.point.material.dispose();
          body.point.geometry.dispose();
          return field;
        });
        const sun = r.planet.solarCenter;
        return {
          name,
          altitude: r.geometry.altitude,
          fields,
          incident: solarSpectrum(Math.hypot(sun.x, sun.y, sun.z) / 149597870700).values,
        };
      });
    } finally {
      renderer.dispose();
    }
  });
  for (const result of results) {
    expect(result.altitude).toBeGreaterThan(0);
    for (let band = 0; band < 12; band++) {
      const actual = result.fields[0],
        unobstructed = result.fields[1];
      expect(actual.spectralIrradiance[band]).toBeGreaterThan(0);
      expect(actual.spectralIrradiance[band] / unobstructed.spectralIrradiance[band]).toBeCloseTo(
        1,
        5,
      );
      expect(actual.centerRadiance[band]).toBeGreaterThan(0);
      expect(actual.centerRadiance[band]).toBeLessThan(result.incident[band] / Math.PI);
    }
  }
});

test('planet zoom frames Saturn and Neptune and keeps tracking during wheel zoom', async ({
  page,
  stellune,
}, testInfo) => {
  await stellune.open(true);
  await stellune.preset({
    date: '2025-09-15T00:00:00Z',
    location: { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 },
    view: { azimuth: 180, altitude: 30, fov: 64 },
    layers: { atmosphere: false, landscape: false, constellations: false, milkyWay: false },
    optics: 'telescope',
  });
  await stellune.objects();
  for (const name of ['Saturn', 'Neptune']) {
    await page.getByRole('searchbox', { name: 'Find a celestial object' }).fill(name);
    await page
      .locator('.search-results')
      .getByRole('button', { name: new RegExp(name) })
      .click();
    await page.getByRole('button', { name: 'Zoom to object', exact: true }).click();
    // Shader warmup on software GPUs can span several slow frames; this is a
    // functional framing check, not a camera animation performance budget.
    await expect
      .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.fov), { timeout: 15000 })
      .toBeLessThan(0.1);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const snapshot = window.__stelluneLab!.snapshot()!;
          return Math.abs(snapshot.altitude - snapshot.selected!.altitude);
        }),
      )
      .toBeLessThan(0.00001);
    await page.waitForTimeout(1800);
    if (name === 'Saturn') {
      const path = testInfo.outputPath('saturn-zoom.png');
      await page.locator('#sky-viewport').screenshot({ path });
      await testInfo.attach('saturn-zoom', { path, contentType: 'image/png' });
    }
  }
  await expect(page.locator('.telemetry')).toContainText('″');
  await page.getByRole('button', { name: 'Close objects', exact: true }).click();
  const sky = page.locator('#sky-viewport'),
    rect = (await sky.boundingBox())!;
  await page.mouse.move(rect.width / 2, rect.height / 2);
  const before = await page.evaluate(() => window.__stelluneLab!.snapshot()!.fov);
  await page.mouse.wheel(0, -200);
  await expect
    .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.fov))
    .toBeLessThan(before * 0.9);
  await page.getByRole('button', { name: 'Resume time', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const snapshot = window.__stelluneLab!.snapshot()!;
        return Math.abs(snapshot.altitude - snapshot.selected!.altitude);
      }),
    )
    .toBeLessThan(0.0001);
  await stellune.objects();
  await page
    .locator('.selected-object')
    .getByRole('button', { name: 'Wide view', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.fov), { timeout: 15000 })
    .toBeGreaterThan(60);
});

test('GPU spectral aperture agrees with Lambert radiometry and point reduction conserves flux', async ({
  page,
  stellune,
}) => {
  await stellune.open(true);
  const result = await page.evaluate(async () => {
    const threeUrl = '/node_modules/.vite/deps/three.js',
      bodyUrl = '/src/rendering/planetary/planetaryBodies.ts',
      sourcesUrl = '/src/science/radiometry/sources.ts';
    const THREE = await import(threeUrl),
      { createPlanetaryBody } = await import(bodyUrl),
      { solarSpectrum } = await import(sourcesUrl);
    const canvas = document.createElement('canvas'),
      renderer = new THREE.WebGLRenderer({ canvas });
    renderer.setSize(8, 8);
    const values = Array<number>(12).fill(0.3),
      observer = { x: 0, y: 0, z: 10000000 },
      solar = solarSpectrum(1),
      asset = {
        id: 'Fixture',
        kind: 'surface',
        shape: { referenceEllipsoid: { radiiMeters: [1000, 1000, 1000] } },
        reflectance: { bands: { unit: '1', values }, model: { kind: 'lambert' } },
        provenance: [],
      };
    const radiator = {
      geometry: {
        id: 'Moon',
        name: 'Moon',
        color: '#ffffff',
        angularRadius: 0.0001,
        altitude: 90,
        distanceAu: 10000000 / 149597870700,
        magnitude: -5,
      },
      direction: { x: 0, y: 0, z: -1 },
      physicalCenter: { x: 0, y: 0, z: -10000000 / 149597870700 },
      shape: { radiusAu: 1000 / 149597870700, surface: 'lambert' },
      spectralIrradiance: solar,
      irradiance: 1,
      occluders: [],
      visibility: 1,
      planet: {
        asset,
        epoch: { scale: 'TDB', julianDay: 2451545 },
        observer,
        solarCenter: { x: 0, y: 0, z: 149597870700 },
        bodyToLocal: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      },
    };
    const body = createPlanetaryBody(radiator),
      camera = new THREE.PerspectiveCamera(0.01, 1, 0.1, 2000);
    camera.updateMatrixWorld();
    body.update(radiator, camera, 64, false);
    body.render(renderer);
    const actual = body.inspect(renderer),
      before = body.photometryStats.integrations;
    const far = {
      ...radiator,
      planet: { ...radiator.planet, observer: { ...observer, z: 20000000 } },
    };
    body.update(far, camera, 64, false);
    body.render(renderer);
    const distant = body.inspect(renderer);
    body.disk.material.dispose();
    body.disk.geometry.dispose();
    body.point.material.dispose();
    body.point.geometry.dispose();
    renderer.dispose();
    return {
      actual,
      distant,
      before,
      after: body.photometryStats.integrations,
      expected: solar.values.map((v: number) => ((v * 0.3 * 2) / 3) * (1000 / 10000000) ** 2),
      central: solar.values.map((v: number) => (v * 0.3) / Math.PI),
    };
  });
  for (let i = 0; i < 12; i++) {
    expect(result.actual.spectralIrradiance[i]! / result.expected[i]!).toBeCloseTo(1, 2);
    expect(result.actual.centerRadiance[i]! / result.central[i]!).toBeCloseTo(1, 2);
    expect(
      result.distant.spectralIrradiance[i]! / result.actual.spectralIrradiance[i]!,
    ).toBeCloseTo(0.25, 5);
  }
  expect(result.after).toBe(result.before);
});
