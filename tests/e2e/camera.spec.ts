import { test, expect } from '../fixtures/stellune.ts';

test("sky drag, zoom and layout work at the project's viewport", async ({ page, stellune }) => {
  await stellune.open();
  await stellune.pause();
  await stellune.settings();
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  const sky = page.locator('#sky-viewport');
  const rect = (await sky.boundingBox())!;
  const telemetry = page.locator('.telemetry');
  const before = await telemetry.textContent();
  const x = rect.x + rect.width * 0.72;
  const y = rect.y + rect.height * 0.43;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - rect.width * 0.18, y + rect.height * 0.08, { steps: 12 });
  await page.mouse.up();
  await expect(telemetry).not.toHaveText(before!);
  const fov = telemetry.locator('span').filter({ hasText: /^FOV/ });
  const fovBefore = await fov.textContent();
  await sky.focus();
  await page.keyboard.down('Equal');
  await page.waitForTimeout(350);
  await page.keyboard.up('Equal');
  await expect(fov).not.toHaveText(fovBefore!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await stellune.settings();
  await expect(page.getByLabel('Observing location')).toBeVisible();
});

test('observer camera keeps spherical anchors through drag, animated wheel and pinch', async ({
  page,
  stellune,
}) => {
  await stellune.open();
  const results = await page.evaluate(async () => {
    const threeUrl = '/node_modules/.vite/deps/three.js',
      controllerUrl = '/src/rendering/camera/controller.ts',
      geometryUrl = '/src/projection/observerCamera.ts';
    const THREE = await import(threeUrl);
    const { StellariumCameraController } = await import(controllerUrl);
    const { screenToSky, DEG } = await import(geometryUrl);
    const canvas = document.createElement('canvas');
    canvas.style.cssText =
      'position:fixed;left:30px;top:40px;width:1000px;height:600px;transform:scale(0.75);transform-origin:top left;';
    document.body.append(canvas);
    const camera = new THREE.PerspectiveCamera(50, 1000 / 600, 0.1, 10);
    const controller = new StellariumCameraController(canvas, camera, {
      azimuth: 180 * DEG,
      altitude: 20 * DEG,
      fov: 50,
    });
    // Let the initial ResizeObserver notification complete before input.
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const viewport = { width: 1000, height: 600 };
    const geometry = () => ({
      azimuthRad: controller.getAzimuthDegrees() * DEG,
      altitudeRad: controller.getAltitudeDegrees() * DEG,
      fovRad:
        viewport.width >= viewport.height
          ? controller.getFov() * DEG
          : 2 *
            Math.atan(
              (viewport.width / viewport.height) * Math.tan((controller.getFov() * DEG) / 2),
            ),
      rollRad: 0,
      projection: 'perspective' as const,
    });
    const ray = (x: number, y: number) => screenToSky(geometry(), viewport, { x, y });
    const error = (direction: readonly [number, number, number], x: number, y: number) => {
      camera.updateMatrixWorld();
      const projected = new THREE.Vector3(direction[0], direction[2], -direction[1]).project(
        camera,
      );
      return Math.hypot(
        ((projected.x + 1) * viewport.width) / 2 - x,
        ((1 - projected.y) * viewport.height) / 2 - y,
      );
    };
    const client = (x: number, y: number) => {
      const rect = canvas.getBoundingClientRect();
      return {
        clientX: rect.left + (x * rect.width) / viewport.width,
        clientY: rect.top + (y * rect.height) / viewport.height,
      };
    };
    const pointer = (type: string, id: number, x: number, y: number) =>
      canvas.dispatchEvent(
        new PointerEvent(type, {
          ...client(x, y),
          pointerId: id,
          pointerType: 'touch',
          bubbles: true,
          cancelable: true,
        }),
      );
    const wheel = (x: number, y: number, deltaY: number, deltaMode = 0) =>
      canvas.dispatchEvent(
        new WheelEvent('wheel', {
          ...client(x, y),
          deltaY,
          deltaMode,
          bubbles: true,
          cancelable: true,
        }),
      );
    try {
      const initial = ray(650, 280);
      pointer('pointerdown', 1, 650, 280);
      pointer('pointermove', 1, 570, 310);
      pointer('pointermove', 1, 500, 350);
      const dragError = error(initial, 500, 350);
      pointer('pointerup', 1, 500, 350);

      const wheelRay = ray(680, 300);
      const fovBefore = controller.getFov();
      wheel(680, 300, -240);
      let wheelError = 0;
      for (let i = 0; i < 120; i++) {
        controller.update(1 / 60);
        wheelError = Math.max(wheelError, error(wheelRay, 680, 300));
      }
      const zoomRatio = controller.getFov() / fovBefore;

      // Baseline resets when a second finger joins and when one finger leaves.
      pointer('pointerdown', 2, 400, 300);
      pointer('pointerdown', 3, 600, 300);
      const pinchRay = ray(500, 300),
        pinchFov = controller.getFov();
      pointer('pointermove', 2, 350, 310);
      pointer('pointermove', 3, 650, 310);
      const pinchError = error(pinchRay, 500, 310);
      const pinchRatio = controller.getFov() / pinchFov;
      pointer('pointerup', 3, 650, 310);
      const remainingRay = ray(350, 310);
      pointer('pointermove', 2, 380, 340);
      const remainingError = error(remainingRay, 380, 340);
      const combinedRay = ray(380, 340);
      wheel(380, 340, -100);
      const combinedZoomError = error(combinedRay, 380, 340);
      pointer('pointermove', 2, 400, 360);
      controller.update(1 / 60);
      const combinedDragError = error(combinedRay, 400, 360);
      pointer('pointercancel', 2, 380, 340);
      const cancelledAzimuth = controller.getAzimuthDegrees();
      pointer('pointermove', 2, 800, 500);
      controller.update(1 / 60);
      const cancelMotion = Math.abs(controller.getAzimuthDegrees() - cancelledAzimuth);

      controller.lookAtAzAlt(210, 30, true);
      controller.isTracking = () => true;
      wheel(800, 200, -10, 1);
      for (let i = 0; i < 120; i++) controller.update(1 / 60);
      const trackedMotion =
        Math.abs(controller.getAzimuthDegrees() - 210) +
        Math.abs(controller.getAltitudeDegrees() - 30);
      controller.lookAtAzAlt(45, 90, true);
      const zenithFinite = camera.quaternion.toArray().every(Number.isFinite);

      pointer('pointerdown', 4, 500, 300);
      window.dispatchEvent(new Event('blur'));
      pointer('pointermove', 4, 800, 400);
      const blurMotion = Math.abs(controller.getAzimuthDegrees() - 45);

      // Exercise the scene's vertical-FOV adapter after a live portrait resize.
      canvas.style.width = '390px';
      canvas.style.height = '844px';
      viewport.width = 390;
      viewport.height = 844;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      controller.isTracking = () => false;
      controller.lookAtAzAlt(180, 20, true);
      controller.setFov(50, true);
      // WheelEvent client coordinates are integers; choose a point whose scaled
      // client coordinates are integral rather than testing a different anchor.
      const portraitRay = ray(280, 432);
      wheel(280, 432, -200);
      let portraitError = 0;
      for (let i = 0; i < 120; i++) {
        controller.update(1 / 60);
        portraitError = Math.max(portraitError, error(portraitRay, 280, 432));
      }
      controller.dispose();
      const disposedFov = controller.getFov();
      wheel(500, 300, -100);
      controller.update(1);
      return {
        dragError,
        wheelError,
        zoomRatio,
        pinchError,
        pinchRatio,
        remainingError,
        combinedZoomError,
        combinedDragError,
        cancelMotion,
        trackedMotion,
        zenithFinite,
        blurMotion,
        portraitError,
        disposeMotion: Math.abs(controller.getFov() - disposedFov),
      };
    } finally {
      controller.dispose();
      canvas.remove();
    }
  });
  expect(results.dragError).toBeLessThan(1e-6);
  expect(results.wheelError).toBeLessThan(1e-6);
  expect(results.zoomRatio).toBeCloseTo(Math.exp(-0.36), 6);
  expect(results.pinchError).toBeLessThan(1e-6);
  expect(results.pinchRatio).toBeCloseTo(2 / 3, 6);
  expect(results.remainingError).toBeLessThan(1e-6);
  expect(results.combinedZoomError).toBeLessThan(1e-6);
  expect(results.combinedDragError).toBeLessThan(1e-6);
  expect(results.cancelMotion).toBeLessThan(1e-9);
  expect(results.trackedMotion).toBeLessThan(1e-9);
  expect(results.zenithFinite).toBe(true);
  expect(results.blurMotion).toBeLessThan(1e-9);
  expect(results.portraitError).toBeLessThan(1e-6);
  expect(results.disposeMotion).toBe(0);
});
