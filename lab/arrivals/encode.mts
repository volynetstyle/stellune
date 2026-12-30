// What a unit of the work between frames takes in SwiftShader: a piece of a sky, a portion of a landscape, a megabyte of a map.
//   node --experimental-strip-types lab/arrivals/encode.mts
import { launchChrome, openSky, startServer } from '../../checks/browser.mts';

const { server, url } = await startServer(5190);
const browser = await launchChrome({ kept: false });
try {
  for (const textures of ['', 'astc']) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    page.on('pageerror', (e) => console.log('page:', e.message));
    await openSky(
      page,
      `${url}?t=2026-06-21T09:30:00Z&az=180&el=-30&fov=60&labels=0&rate=0&terrain=0&land=field${textures ? '&textures=' + textures : ''}`,
    );
    const result = await page.evaluate(async () => {
      holdFrames(true);
      globalThis.skiesAhead = true;
      const { renderer } = (window as unknown as { stellune: { renderer: any } }).stellune,
        { device } = renderer as { device: GPUDevice };
      const done = () => device.queue.onSubmittedWorkDone();
      await done();
      const out: [string, number, number, number][] = [];
      const time = async (name: string, work: (give: (f: (units: number) => number) => Promise<void>) => Promise<void>) => {
        let units = 0,
          ms = 0,
          most = 0,
          n = 0;
        await work(async (f) => {
          const from = performance.now(),
            given = f(20);
          await done();
          const took = performance.now() - from;
          // The first compiles its program.
          if (n++) {
            units += given;
            ms += took;
            most = Math.max(most, took);
          }
        });
        out.push([name, units, ms, most]);
      };
      await time('skies', async (give) => {
        for (let i = 0; i < 8; i++) await give(() => renderer.skyMap.ahead(12) as number);
      });
      const path = '/src/render/landscape.ts',
        { loadLandscape } = await import(path),
        { signal } = new AbortController();
      let format = '';
      for (const id of ['rogland', 'pisztyk'])
        await time(id, async (give) => void ({ format } = await loadLandscape(device, id, signal, give)));
      const scene = '/src/render/scene.ts',
        { loadMilkyWay } = await import(scene);
      await time('Milky Way', async (give) => void (await loadMilkyWay(device, signal, give)));
      return { format, out };
    });
    console.log(`\n${result.format}`);
    for (const [name, units, ms, most] of result.out)
      console.log(
        `${name.padEnd(12)} ${units.toFixed(0).padStart(6)} units, ${(ms / units).toFixed(2).padStart(7)} ms each, most ${most.toFixed(0)} ms for a portion`,
      );
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
