// How often the dev server reloads the planetarium on a cold cache: node checks/cold-reload.mts [with|without]
import { rmSync } from 'node:fs';
import { firefox, webkit, chromium } from 'playwright-core';
import { createServer, createLogger } from 'vite';

const include = ['@photostructure/tz-lookup', ...(process.argv[2] === 'with' ? ['fzstd'] : [])];
const engines = { webkit, firefox, chromium };
let port = 5300, reloads = 0, runs = 0;
for (let round = 0; round < 3; round++)
  for (const [name, engine] of Object.entries(engines)) {
    const cacheDir = `.tmp/cold-${port}`;
    const said: string[] = [];
    const customLogger = createLogger('info');
    customLogger.info = (m) => void said.push(m.replace(/\x1b\[[0-9;]*m/g, ''));
    const server = await createServer({ cacheDir, customLogger, optimizeDeps: { include }, server: { port: port++ } });
    await server.listen();
    const browser = await engine.launch();
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const { gpu } = navigator;
      if (gpu) gpu.requestAdapter = async () => null;
    });
    const from = Date.now(), at: number[] = [];
    page.on('framenavigated', (f) => f === page.mainFrame() && at.push(Date.now() - from));
    let shown = 0;
    await page.goto(server.resolvedUrls!.local[0]! + 'sky/');
    await page.waitForFunction(() => document.body.dataset.error, null, { timeout: 20_000 }).then(() => (shown = Date.now() - from), () => {});
    await page.waitForTimeout(4000);
    runs++;
    if (at.length > 1) reloads++;
    console.log(`${name}: navigations at ${at.join(', ')} ms; message at ${shown} ms; vite: ${said.filter((m) => /optimi|reload/.test(m)).join(' | ')}`);
    await browser.close();
    await server.close();
    rmSync(cacheDir, { recursive: true, force: true });
  }
console.log(`${process.argv[2]} fzstd in include: ${reloads} of ${runs} cold starts reloaded`);
process.exit(0);
