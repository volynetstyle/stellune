// Renders the low Moon of README.md with this checkout's app and prints the mean colours of a few places.
//   STELLUNE_GPU=swiftshader node --experimental-strip-types lab/low-moon/render.mts      (out/<name>.png, out/colours.json)
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { benign, launchChrome, root, startServer } from '../../checks/browser.mts';

const out = `${root}lab/low-moon/out`;
mkdirSync(out, { recursive: true });
const t = 't=2021-07-23T00:37:03Z&land=field&labels=0&rate=0';
// `panel` is the view of observed/panel.png. `eye` differs from it only in the field, for scale.
const VIEWS = { panel: `${t}&az=226.33&el=0.19&fov=1.41`, eye: `${t}&az=226.33&el=2&fov=20` };
const { server, url } = await startServer(5187);
const browser = await launchChrome();
const colours: Record<string, unknown> = {};
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1852, height: 852 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await page.goto(`${url}?${VIEWS.panel}`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  for (const [name, view] of Object.entries(VIEWS)) {
    await page.evaluate(
      (q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q),
      view,
    );
    const error = await page.evaluate(() => document.body.dataset.error);
    if (error) errors.push(error);
    await page.waitForTimeout(1500);
    const png = await page.screenshot({ path: `${out}/${name}.png` });
    if (name !== 'panel') continue;
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // The places measured in observed/panel.png (README.md), 7 × 7 pixels each.
    for (const [place, [x, y]] of Object.entries({
      moonTop: [950, 315],
      moonMiddle: [950, 430],
      haloRight: [1120, 380],
      haloAbove: [950, 280],
      skyLeft: [300, 300],
      skyAbove: [600, 100],
    }) as [string, [number, number]][]) {
      const mean = [0, 0, 0];
      for (let j = -3; j <= 3; j++)
        for (let i = -3; i <= 3; i++)
          for (let c = 0; c < 3; c++) mean[c]! += data[3 * ((y + j) * info.width + x + i) + c]! / 49;
      colours[place] = mean.map((v) => Math.round(v));
    }
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/colours.json`, JSON.stringify(colours, null, 1) + '\n');
console.log(colours);
if (errors.length) throw new Error([...new Set(errors)].join('\n'));
