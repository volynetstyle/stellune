import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { skyCases } from '../config/skyCases.ts';
import { test, expect, inspectClient } from '../fixtures/stellune.ts';

for (const scenario of skyCases) {
  test(scenario.id, async ({ page, stellune, runtimeIdentity }, testInfo) => {
    await stellune.open(true);
    let preset = scenario.preset;
    if (scenario.followMoon) {
      await stellune.preset(preset);
      const moon = await page.evaluate(() =>
        window.__stelluneLab!.snapshot()!.bodies.find((body) => body.id === 'Moon')!,
      );
      preset = {
        ...preset,
        view: { azimuth: moon.azimuth, altitude: moon.altitude, fov: preset.view.fov },
      };
    }
    await stellune.preset(preset);
    await page.waitForFunction(
      () => document.querySelector('#sky-viewport')?.getAttribute('data-scene-ready') === 'true',
    );
    const snapshot = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.__stelluneLab!.snapshot())),
    );
    expect(snapshot.date).toBe(new Date(preset.date).toISOString());
    expect(snapshot.location.latitude).toBe(preset.location.latitude);
    expect(snapshot.location.longitude).toBe(preset.location.longitude);
    expect(snapshot.fov).toBeCloseTo(preset.view.fov, 4);
    const sun = snapshot.bodies.find((body: { id: string }) => body.id === 'Sun');
    expect(sun.altitude).toBeGreaterThanOrEqual(scenario.sunAltitude[0]);
    expect(sun.altitude).toBeLessThanOrEqual(scenario.sunAltitude[1]);
    if (scenario.moonAboveHorizon)
      expect(
        snapshot.bodies.find((body: { id: string }) => body.id === 'Moon').altitude,
      ).toBeGreaterThan(0);

    const screenshot = testInfo.outputPath(`${scenario.id}.png`);
    await page.screenshot({
      path: screenshot,
      animations: 'disabled',
      // Keep time/status/camera telemetry while uncovering the entire rendered sky.
      style: '.object-panel, .settings-panel, .sky-instructions { visibility: hidden !important; }',
    });
    Object.assign(runtimeIdentity, { client: await inspectClient(page) });
    const metadata = {
      id: scenario.id,
      title: scenario.title,
      preset,
      snapshot,
      environment: runtimeIdentity,
      lighting: await page.evaluate(() => window.__stelluneLab!.lighting()),
      review: 'Manual visual review; this capture is not an approved pixel baseline.',
      hiddenOverlays: ['object-panel', 'settings-panel', 'sky-instructions'],
    };
    const json = testInfo.outputPath(`${scenario.id}.json`);
    await writeFile(json, JSON.stringify(metadata, null, 2));
    await testInfo.attach(scenario.id, { path: screenshot, contentType: 'image/png' });
    await testInfo.attach(`${scenario.id}-metadata`, {
      path: json,
      contentType: 'application/json',
    });
    const gallery = resolve('artifacts/sky', testInfo.project.name);
    await mkdir(gallery, { recursive: true });
    await copyFile(screenshot, resolve(gallery, `${scenario.id}.png`));
    await copyFile(json, resolve(gallery, `${scenario.id}.json`));
  });
}
