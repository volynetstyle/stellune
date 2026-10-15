import { test, expect } from '../fixtures/stellune.ts';

for (const projection of ['stereographic', 'certified', 'natural'] as const) {
  test(`${projection} shaders use inverse rays and project the back hemisphere`, async ({
    page,
  }) => {
    await page.goto('/tools/testing/projection.html');
    await page.waitForFunction(() => document.documentElement.dataset.projectionReady === 'true');
    const result = await page.evaluate(async (projection) => {
      const {
        three: THREE,
        projection: { prepareProjection },
        geometry,
      } = window.__stelluneProjectionModules!;
      const canvas = document.createElement('canvas'),
        renderer = new THREE.WebGLRenderer({ canvas });
      renderer.setSize(320, 200);
      const target = new THREE.WebGLRenderTarget(320, 200, {
        type: THREE.FloatType,
        depthBuffer: false,
      });
      const camera = new THREE.PerspectiveCamera(185, 1.6, 0.1, 100);
      camera.userData.projection = projection;
      camera.userData.viewerDistance = geometry.viewportViewer({ width: 320, height: 200 });
      camera.updateMatrixWorld();
      const material = new THREE.ShaderMaterial({
        vertexShader: 'void main(){gl_Position = vec4(position.xy,0.0,1.0);}',
        fragmentShader: 'void main(){gl_FragColor=vec4(skyWorldRay(gl_FragCoord.xy)*0.5+0.5,1.0);}',
        depthTest: false,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material),
        scene = new THREE.Scene();
      prepareProjection(mesh);
      scene.add(mesh);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      const pixels = new Float32Array(320 * 200 * 4);
      renderer.readRenderTargetPixels(target, 0, 0, 320, 200, pixels);
      let inverseError = 0;
      for (const [x, y] of [
        [160, 100],
        [20, 20],
        [290, 180],
      ] as const) {
        const ray = geometry.screenToCameraRay(
          { ...geometry.DEFAULT_CAMERA, projection, fovRad: 185 * geometry.DEG },
          { width: 320, height: 200 },
          { x: x + 0.5, y: 200 - y - 0.5 },
        );
        for (let k = 0; k < 3; k++)
          inverseError = Math.max(
            inverseError,
            Math.abs(pixels[(y * 320 + x) * 4 + k]! * 2 - 1 - ray[k]! * (k === 2 ? -1 : 1)),
          );
      }
      const pointMaterial = new THREE.ShaderMaterial({
        vertexShader:
          'void main(){gl_PointSize=5.0;gl_Position=skyProject(modelViewMatrix*vec4(position,1.0));}',
        fragmentShader: 'void main(){gl_FragColor=vec4(1.0,0.0,0.0,1.0);}',
        depthTest: false,
      });
      // This visible stereo ray is behind the perspective camera's equatorial plane.
      const ray = geometry.screenToCameraRay(
        { ...geometry.DEFAULT_CAMERA, projection, fovRad: 185 * geometry.DEG },
        { width: 320, height: 200 },
        { x: 288, y: 35 },
      );
      const point = new THREE.Points(
        new THREE.BufferGeometry().setAttribute(
          'position',
          new THREE.Float32BufferAttribute([ray[0], ray[1], -ray[2]], 3),
        ),
        pointMaterial,
      );
      prepareProjection(point);
      scene.remove(mesh);
      scene.add(point);
      renderer.setClearColor(0);
      renderer.clear();
      renderer.render(scene, camera);
      const sample = new Float32Array(4);
      renderer.readRenderTargetPixels(target, 288, 164, 1, 1, sample);
      const backHemisphere = ray[2] < 0;
      material.dispose();
      mesh.geometry.dispose();
      pointMaterial.dispose();
      point.geometry.dispose();
      target.dispose();
      renderer.dispose();
      return { inverseError, backHemisphere, red: sample[0]!, green: sample[1]! };
    }, projection);
    expect(result.inverseError).toBeLessThan(1e-5);
    expect(result.backHemisphere).toBe(true);
    expect(result.red).toBeGreaterThan(0.9);
    expect(result.green).toBeLessThan(0.01);
  });

  test(`${projection} point photometry conserves flux and clips lines crossing the antipode`, async ({
    page,
  }) => {
    await page.goto('/tools/testing/projection.html');
    await page.waitForFunction(() => document.documentElement.dataset.projectionReady === 'true');
    const result = await page.evaluate(async (projection) => {
      const {
        three: T,
        projection: { prepareProjection, unprojectDirection, pixelSolidAngle },
        radiance: { createPointMaterial },
        optics: { createOpticalPsfKernel },
        photometry: { SPECTRAL_RESPONSE_WEIGHTS },
        geometry: cpu,
      } = window.__stelluneProjectionModules!;
      const renderer = new T.WebGLRenderer({ canvas: document.createElement('canvas') });
      renderer.setSize(320, 200);
      const camera = new T.PerspectiveCamera(185, 1.6, 0.1, 100);
      camera.userData.projection = projection;
      camera.userData.viewerDistance = cpu.viewportViewer({ width: 320, height: 200 });
      camera.updateMatrixWorld();
      const target = new T.WebGLRenderTarget(320, 200, { type: T.FloatType, depthBuffer: false }),
        scene = new T.Scene();
      renderer.setRenderTarget(target);
      renderer.setClearColor(0);
      const material = createPointMaterial(),
        kernel = new T.DataTexture(
          new Float32Array(createOpticalPsfKernel(32, 4, 2.5, 'eye')),
          32,
          32,
          T.RedFormat,
          T.FloatType,
        );
      kernel.minFilter = kernel.magFilter = T.NearestFilter;
      kernel.needsUpdate = true;
      Object.assign(material.uniforms, {
        transportEnabled: { value: 0 },
        transportWeights: {
          value: SPECTRAL_RESPONSE_WEIGHTS.map((v: number[]) => new T.Vector4(...v)),
        },
      });
      for (const name of ['atmosphere', 'ground', 'eyeVisibility', 'refraction', 'scintillation'])
        material.uniforms[name]!.value = 0;
      material.uniforms.psf!.value = kernel;
      material.uniforms.psfSize!.value = 32;
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute([0, 0, -1], 3));
      for (const [name, values, size] of [
        ['flux', [1], 1],
        ['magnitude', [0], 1],
        ['sourceColor', [1, 1, 1], 3],
        ['spectrum0', [1, 1, 1, 1], 4],
        ['spectrum1', [1, 1, 1, 1], 4],
        ['spectrum2', [1, 1, 1, 1], 4],
      ] as const)
        geometry.setAttribute(name, new T.Float32BufferAttribute(values, size));
      const point = new T.Points(geometry, material);
      scene.add(point);
      prepareProjection(point);
      const pixels = new Float32Array(320 * 200 * 4),
        energies: number[] = [];
      for (const [x, y] of [
        [0, 0],
        [0.65, 0.5],
      ] as const) {
        const ray = unprojectDirection(camera, x, y);
        geometry.getAttribute('position').setXYZ(0, ray.x, ray.y, ray.z);
        geometry.getAttribute('position').needsUpdate = true;
        renderer.clear();
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, 320, 200, pixels);
        let energy = 0;
        for (let py = 0; py < 200; py++)
          for (let px = 0; px < 320; px++) {
            const ray = unprojectDirection(
              camera,
              ((px + 0.5) / 320) * 2 - 1,
              ((py + 0.5) / 200) * 2 - 1,
            );
            const omega = pixelSolidAngle(camera, 200, ray);
            energy += pixels[(py * 320 + px) * 4]! * omega;
          }
        energies.push(energy);
      }
      scene.remove(point);
      const lineGeometry = new T.BufferGeometry().setAttribute(
        'position',
        new T.Float32BufferAttribute([0.02, 0, 1, -0.02, 0, 1], 3),
      );
      const lineMaterial = new T.LineBasicMaterial({ color: 0xffffff }),
        line = new T.LineSegments(lineGeometry, lineMaterial);
      scene.add(line);
      prepareProjection(line);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, 320, 200, pixels);
      const strayLine = pixels.some((v: number, i: number) => i % 4 !== 3 && v > 0);
      kernel.dispose();
      geometry.dispose();
      material.dispose();
      lineGeometry.dispose();
      lineMaterial.dispose();
      target.dispose();
      renderer.dispose();
      return { center: energies[0]!, offAxis: energies[1]!, strayLine };
    }, projection);
    expect(result.center).toBeGreaterThan(0);
    expect(result.offAxis / result.center).toBeCloseTo(1, 1);
    expect(result.strayLine).toBe(false);
  });
}

for (const projection of ['stereographic', 'certified', 'natural'] as const) {
  test(`${projection} view renders every layer with roll and picks a body and its upright label`, async ({
    page,
    stellune,
  }, testInfo) => {
    await stellune.open(true);
    const preset = {
      date: '2025-09-15T00:00:00Z',
      location: { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 },
      view: {
        azimuth: 180,
        altitude: 45,
        fov: 185,
        projection,
        cameraMode: 'free' as const,
        roll: 37,
      },
      layers: {
        atmosphere: true,
        landscape: true,
        grid: true,
        constellations: true,
        milkyWay: true,
        labels: true,
      },
    };
    await stellune.preset(preset);
    await expect
      .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.projection))
      .toBe(projection);
    await expect
      .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.roll))
      .toBeCloseTo(37, 2);
    await page.getByRole('button', { name: 'Close settings', exact: true }).click();
    await page.getByRole('button', { name: 'Close objects', exact: true }).click();
    const path = testInfo.outputPath('stereo-all-layers.png');
    await page.locator('#sky-viewport').screenshot({ path });
    await testInfo.attach('stereo-all-layers', { path, contentType: 'image/png' });
    const moon = await page.evaluate(() =>
      window.__stelluneLab!.snapshot()!.bodies.find((b) => b.id === 'Moon')!,
    );
    await stellune.preset({
      ...preset,
      view: { ...preset.view, azimuth: moon.azimuth + 12, altitude: moon.altitude + 8, fov: 110 },
    });
    const point = await page.evaluate(async (kind) => {
      const url = '/src/projection/observerCamera.ts',
        g = await import(url),
        snapshot = window.__stelluneLab!.snapshot()!,
        canvas = document.querySelector<HTMLCanvasElement>('#sky-viewport')!,
        rect = canvas.getBoundingClientRect();
      const body = snapshot.bodies.find((b) => b.id === 'Moon')!;
      const projection = g.skyToScreen(
        {
          azimuthRad: snapshot.azimuth * g.DEG,
          altitudeRad: snapshot.altitude * g.DEG,
          rollRad: snapshot.roll * g.DEG,
          fovRad: snapshot.fov * g.DEG,
          projection: kind,
        },
        { width: rect.width, height: rect.height },
        g.fromAltAz(body.azimuth * g.DEG, body.altitude * g.DEG),
      )!;
      return {
        x: rect.left + projection.x,
        y: rect.top + projection.y,
        radius: body.angularRadius ?? 0,
        viewportHeight: rect.height,
      };
    }, projection);
    await page.mouse.click(point.x, point.y);
    await expect
      .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.selected?.id))
      .toBe('Moon');
    await page.getByRole('button', { name: 'Close objects', exact: true }).click();
    // Clear through the preset while retaining the same camera and label anchor.
    await stellune.preset({
      ...preset,
      view: { ...preset.view, azimuth: moon.azimuth + 12, altitude: moon.altitude + 8, fov: 110 },
    });
    await page.mouse.click(point.x + 67, point.y - 20);
    await expect
      .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()!.selected?.id))
      .toBe('Moon');
  });

  test(`${projection} projection, free orientation and roll settings survive reload`, async ({
    page,
    stellune,
  }) => {
    await stellune.open();
    await stellune.settings();
    await page.getByLabel('Sky projection', { exact: true }).selectOption(projection);
    await page.getByLabel('Camera orientation', { exact: true }).selectOption('free');
    await page.getByLabel('Camera roll', { exact: true }).fill('41');
    await page.getByLabel('Camera roll', { exact: true }).dispatchEvent('change');
    await page.getByLabel('Camera roll', { exact: true }).press('Tab');
    await expect(page.getByLabel('Camera roll', { exact: true })).toHaveValue('41.0');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.reload();
    await expect(page.locator('#sky-viewport')).toHaveAttribute('data-scene-ready', 'true');
    await stellune.settings();
    await expect(page.getByLabel('Sky projection', { exact: true })).toHaveValue(projection);
    await expect(page.getByLabel('Camera orientation', { exact: true })).toHaveValue('free');
    await expect(page.getByLabel('Camera roll', { exact: true })).toHaveValue('41.0');
  });
}

for (const projection of ['stereographic', 'certified', 'natural'] as const) {
  test(`free ${projection} controller keeps anchors at poles during drag, wheel and two-finger roll`, async ({
    page,
  }) => {
    await page.goto('/tools/testing/projection.html');
    await page.waitForFunction(() => document.documentElement.dataset.projectionReady === 'true');
    const result = await page.evaluate(async (projection) => {
      const {
        three: T,
        camera: { StellariumCameraController },
        geometry: g,
      } = window.__stelluneProjectionModules!;
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:600px';
      canvas.tabIndex = 0;
      document.body.append(canvas);
      const camera = new T.PerspectiveCamera(100, 1000 / 600, 0.1, 100),
        c = new StellariumCameraController(canvas, camera, {
          azimuth: Math.PI,
          altitude: 20 * g.DEG,
          fov: 100,
        });
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      c.setProjection(projection);
      c.setFov(185, true);
      c.setCameraMode('free');
      c.lookAtAzAlt(45, 90, true);
      c.setRoll(30, true);
      const viewport = { width: 1000, height: 600 },
        state = () => ({
          azimuthRad: c.getAzimuthDegrees() * g.DEG,
          altitudeRad: c.getAltitudeDegrees() * g.DEG,
          rollRad: c.getRollDegrees() * g.DEG,
          fovRad: c.getFov() * g.DEG,
          projection,
        });
      const pointer = (type: string, id: number, x: number, y: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          }),
        );
      try {
        const ray = g.screenToSky(state(), viewport, { x: 500, y: 300 });
        pointer('pointerdown', 1, 500, 300);
        pointer('pointermove', 1, 790, 160);
        const dragError = g.angularSeparation(
          ray,
          g.screenToSky(state(), viewport, { x: 790, y: 160 }),
        );
        pointer('pointerup', 1, 790, 160);
        const zoomRay = g.screenToSky(state(), viewport, { x: 750, y: 300 });
        canvas.dispatchEvent(
          new WheelEvent('wheel', { clientX: 750, clientY: 300, deltaY: -200, cancelable: true }),
        );
        let wheelError = 0;
        for (let i = 0; i < 120; i++) {
          c.update(1 / 60);
          wheelError = Math.max(
            wheelError,
            g.angularSeparation(zoomRay, g.screenToSky(state(), viewport, { x: 750, y: 300 })),
          );
        }
        c.lookAtAzAlt(180, 20, true);
        c.setRoll(0, true);
        pointer('pointerdown', 2, 400, 300);
        pointer('pointerdown', 3, 600, 300);
        const twistRay = g.screenToSky(state(), viewport, { x: 500, y: 300 });
        pointer('pointermove', 2, 450, 213.39746);
        pointer('pointermove', 3, 550, 386.60254);
        const twistError = g.angularSeparation(
            twistRay,
            g.screenToSky(state(), viewport, { x: 500, y: 300 }),
          ),
          twistRoll = c.getRollDegrees();
        pointer('pointercancel', 2, 450, 213.39746);
        pointer('pointercancel', 3, 550, 386.60254);
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', cancelable: true }));
        for (let i = 0; i < 30; i++) c.update(1 / 60);
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
        const keyboardRoll = c.getRollDegrees();
        c.lookAtAzAlt(180, 89, true);
        c.setFov(100, true);
        c.setRoll(0, true);
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', cancelable: true }));
        for (let i = 0; i < 60; i++) c.update(1 / 60);
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
        const crossedPole = c.getAltitudeDegrees() < 85;
        c.setCameraMode('horizon');
        return {
          dragError,
          wheelError,
          twistError,
          twistRoll,
          keyboardRoll,
          crossedPole,
          alignedRoll: c.getRollDegrees(),
          finite: camera.quaternion.toArray().every(Number.isFinite),
        };
      } finally {
        c.dispose();
        canvas.remove();
      }
    }, projection);
    expect(result.dragError, JSON.stringify(result)).toBeLessThan(1e-8);
    expect(result.wheelError).toBeLessThan(1e-8);
    expect(result.twistError).toBeLessThan(1e-8);
    expect(result.twistRoll).toBeCloseTo(60, 2);
    expect(Math.abs(result.keyboardRoll - result.twistRoll)).toBeGreaterThan(10);
    expect(result.crossedPole).toBe(true);
    expect(result.alignedRoll).toBe(0);
    expect(result.finite).toBe(true);
  });
}

declare global {
  interface Window {
    __stelluneProjectionModules?: {
      three: typeof import('three');
      projection: typeof import('../../src/rendering/camera/projection.ts');
      camera: typeof import('../../src/rendering/camera/controller.ts');
      geometry: typeof import('../../src/projection/observerCamera.ts');
      radiance: typeof import('../../src/rendering/radiance.ts');
      optics: typeof import('../../src/science/optics/psf.ts');
      photometry: typeof import('../../src/science/photometry/response.ts');
    };
  }
}
