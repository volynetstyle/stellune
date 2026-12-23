// Lab only: one landscape at its own place: the round at noon, the ground, sunset, a moonlit and a moonless night.
//   node --experimental-strip-types checks/shots.mts <id>
import { mkdirSync, readFileSync } from 'node:fs';
import { benign, launchChrome, root, startServer } from './browser.mts';

const id = process.argv[2]!;
const { source } = JSON.parse(readFileSync(`${root}public/data/landscapes/${id}.json`, 'utf8')) as {
  source: { taken: string; site: { latitude: number; longitude: number } };
};
const { latitude, longitude } = source.site,
  day = source.taken.slice(0, 10);
const at = (date: string, solarHour: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + (solarHour - longitude / 15) * 3600e3).toISOString().slice(0, 19) + 'Z';
const scenes: Record<string, string> = {
  ...Object.fromEntries([0, 90, 180, 270].map((az) => [`noon-${az}`, `t=${at(day, 12)}&az=${az}&el=3&fov=95`])),
  down: `t=${at(day, 12)}&az=${latitude > 0 ? 0 : 180}&el=-35&fov=80`,
  sunset: `t=${at('2026-09-22', 17.8)}&look=sun&fov=60`,
  moon: `t=${at('2026-09-26', 23)}&az=${latitude > 0 ? 180 : 0}&el=10&fov=90`,
  moonless: `t=${at('2026-09-11', 23)}&az=${latitude > 0 ? 180 : 0}&el=10&fov=90`,
};
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5181);
const browser = await launchChrome();
const errors: string[] = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('console', (m) => {
  if ((m.type() === 'error' || m.type() === 'warning') && !benign(m.text())) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(e.message));
try {
  const query = (s: string) => `${s}&lat=${latitude}&lon=${longitude}&land=${id}&labels=0&rate=0`;
  await page.goto(`${url}?${query(Object.values(scenes)[0]!)}`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  for (const [name, scene] of Object.entries(scenes)) {
    await page.evaluate(
      (q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q),
      query(scene),
    );
    const error = await page.evaluate(() => document.body.dataset.error);
    if (error) errors.push(error);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${out}/${id}-${name}.png` });
    console.log(`${id} ${name}: ${scene}`);
  }
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) {
  console.error([...new Set(errors)].slice(0, 5).join('\n'));
  process.exit(1);
}
