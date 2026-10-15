import { test, expect } from '../fixtures/stellune.ts';

test('core production bundle starts offline and restores observation preferences', async ({
  page,
  context,
  stellune,
}) => {
  await stellune.open();
  await page.locator('.about-details summary').click();
  await expect(page.getByTestId('offline-status')).toHaveAttribute('data-ready', 'true', {
    timeout: 30000,
  });
  await expect(
    page.getByRole('heading', { name: 'The sky, always with you', exact: true }),
  ).toBeVisible();
  await stellune.settings();
  await page.getByLabel('Observing location', { exact: true }).selectOption('Teide');
  await stellune.pause();
  await page.getByLabel('Date and time UTC').fill('2024-04-08T18:42');
  await page.getByLabel('Date and time UTC').dispatchEvent('change');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-scene-ready', 'true', {
    timeout: 20000,
  });
  await expect(page.getByLabel('Observing location', { exact: true })).toHaveValue('Teide');
  await expect(page.getByTestId('simulation-time')).toHaveAttribute(
    'datetime',
    '2024-04-08T18:42:00.000Z',
  );
  await expect(page.locator('main')).toHaveAttribute('data-time-scale', '0');
  await page.locator('.about-details summary').click();
  // Network emulation can leave navigator.onLine tied to the host OS. Verify actual
  // offline fetch failure independently, and assert the badge against the browser signal.
  expect(
    await page.evaluate(async () => {
      try {
        await fetch('/offline-network-probe', { cache: 'no-store' });
        return false;
      } catch {
        return true;
      }
    }),
  ).toBe(true);
  await expect(page.getByTestId('offline-status')).toContainText(
    (await page.evaluate(() => navigator.onLine))
      ? 'Offline version ready · connected'
      : 'Working offline',
  );
  // A second launch proves that the offline shell and lazy chunks remain reusable.
  await page.locator('#interface-language').selectOption('uk');
  await page.reload();
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-layers-ready', 'true', {
    timeout: 20000,
  });
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(page.getByRole('button', { name: 'Місяць', exact: true })).toBeVisible();
  await page.locator('#interface-language').selectOption('en');
  await expect(page.getByRole('button', { name: 'Moon', exact: true })).toBeVisible();
});

test('planet detail is absent from core precache and visited maps remain available offline', async ({
  page,
  context,
  stellune,
}) => {
  await stellune.open(true);
  await page.locator('.about-details summary').click();
  await expect(page.getByTestId('offline-status')).toHaveAttribute('data-ready', 'true', {
    timeout: 30000,
  });
  const cachedDetails = () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith('stellune-offline-'));
      const requests = (
        await Promise.all(names.map(async (name) => (await caches.open(name)).keys()))
      ).flat();
      return requests
        .map((request) => new URL(request.url).pathname)
        .filter((path) => path.startsWith('/planetary/'));
    });
  expect(await cachedDetails()).toEqual([]);
  await stellune.preset({
    date: '2025-09-15T00:00:00Z',
    location: { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 },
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
  const preset = await page.evaluate(() => {
    const snapshot = window.__stelluneLab!.snapshot()!,
      body = snapshot.bodies.find((body) => body.id === 'Saturn')!;
    const height = document.querySelector<HTMLCanvasElement>('#sky-viewport')!.height;
    return {
      date: '2025-09-15T00:00:00Z',
      location: snapshot.location,
      view: {
        azimuth: body.azimuth,
        altitude: body.altitude,
        fov: (2 * Math.atan((body.angularRadius * height) / 440) * 180) / Math.PI,
      },
      layers: {
        atmosphere: false,
        landscape: false,
        labels: false,
        constellations: false,
        milkyWay: false,
      },
      optics: 'telescope' as const,
    };
  });
  await page.evaluate((preset) => window.__stelluneLab!.setPreset(preset), preset);
  await expect
    .poll(cachedDetails, { timeout: 15000 })
    .toContain('/planetary/textures/saturn-2048.jpg');
  expect(
    (await cachedDetails())
      .filter((path) => path.includes('/textures/'))
      .every((path) => path.includes('saturn-')),
  ).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-scene-ready', 'true', {
    timeout: 20000,
  });
  await page.waitForFunction(() => !!window.__stelluneLab);
  await page.evaluate((preset) => window.__stelluneLab!.setPreset(preset), preset);
  await page.locator('.about-details summary').click();
  await expect(page.getByTestId('offline-status')).toHaveAttribute('data-ready', 'true');
  await page.waitForTimeout(1200);
  await expect(page.locator('.scene-error')).not.toBeVisible();
  expect(await cachedDetails()).toContain('/planetary/textures/saturn-2048.jpg');
});

test('settings export and validated import work without a server', async ({ page, stellune }) => {
  await stellune.open();
  await page.locator('.about-details summary').click();
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      prompt: async () => {
        document.documentElement.dataset.installPrompt = 'shown';
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(event);
  });
  await page.getByRole('button', { name: 'Install Stellune', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-install-prompt', 'shown');
  await page.screenshot({ path: 'test-results/local-first-panel.png' });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export settings', exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('stellune-observation.json');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const preferences = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('stellune:preferences:v1')!),
  );
  preferences.observer = { name: 'Teide', latitude: 28.3006, longitude: -16.5106, elevation: 2390 };
  preferences.timeScale = 0;
  await page.getByLabel('Stellune settings file').setInputFiles({
    name: 'settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(preferences)),
  });
  await expect(page.getByLabel('Observing location', { exact: true })).toHaveValue('Teide');
  await page.getByLabel('Stellune settings file').setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":1}'),
  });
  await expect(page.getByText('Could not read settings.', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Observing location', { exact: true })).toHaveValue('Teide');
});
