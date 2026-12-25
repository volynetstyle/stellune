// What a place costs before and after: A, B, A, B ... each in a fresh page of its own checkout, on one machine.
//   node --experimental-strip-types lab/bent/cost.mts <checkout of A> [rounds]
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launchChrome, root } from '../../checks/browser.mts';

const roots = { A: resolve(process.argv[2]!), B: resolve(root) },
  rounds = Number(process.argv[3] ?? 4);
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
const browser = await launchChrome();
const times: Record<string, { cpu: number[]; gpu: number[] }> = { A: { cpu: [], gpu: [] }, B: { cpu: [], gpu: [] } };
const urls: Record<string, string> = {},
  servers = [];
for (const [name, dir] of Object.entries(roots)) {
  const server = await createServer({
    root: dir,
    configFile: dir + '/vite.config.ts',
    logLevel: 'error',
    cacheDir: dir + '/.tmp/vite-cost-' + name,
    server: { port: 5230 + servers.length },
  });
  await server.listen();
  servers.push(server);
  urls[name] = server.resolvedUrls!.local[0]! + 'sky/';
}
for (let round = 0; round < rounds; round++)
  for (const name of ['A', 'B']) {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 });
    await page.goto(`${urls[name]}?t=2026-06-21T12:00:00Z&lat=45&lon=0&h=0&rate=0&labels=0&terrain=0`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
    const { cpu, gpu } = await page.evaluate(async () => {
      const { renderer: r, state } = (window as any).stellune;
      r.render = () => {};
      const { placePhysics } = await import(new URL('/src/physics/place.ts', location.href).href);
      const cpu: number[] = [],
        gpu: number[] = [];
      const { site, eyeHeight, atmosphere } = state.place;
      for (let i = 0; i < 9; i++) {
        const start = performance.now();
        const physics = placePhysics(site, eyeHeight, atmosphere);
        cpu.push(performance.now() - start);
        await r.device.queue.onSubmittedWorkDone();
        const submitted = performance.now();
        r.atmosphere.set(state.place, physics);
        await r.device.queue.onSubmittedWorkDone();
        gpu.push(performance.now() - submitted);
      }
      return { cpu, gpu };
    });
    await page.close();
    times[name]!.cpu.push(middle(cpu));
    times[name]!.gpu.push(middle(gpu));
    console.log(round, name, 'CPU', middle(cpu).toFixed(1), 'ms; tables on the GPU', middle(gpu).toFixed(1), 'ms');
  }
for (const what of ['cpu', 'gpu'] as const)
  console.log(what, 'A', middle(times.A![what]).toFixed(1), 'ms -> B', middle(times.B![what]).toFixed(1), 'ms');
await browser.close();
for (const server of servers) await server.close();
