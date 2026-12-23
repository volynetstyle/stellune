// One light, one exposure (shaders/light.wgsl, place.wgsl, display.wgsl):
//  - law:      what the canvas gets is the law in Float64 (light-law.ts) on the light and the state of the same frame;
//  - one path: the Moon's light in the scene's target, or in that of the points, gives the same picture, whatever share of it;
//  - glare:    the light that the eye scatters does not depend on whether the Moon or the Sun has sent it.
//   node --experimental-strip-types checks/places.mts [--shard=1/2]
import assert from 'node:assert/strict';
import { benign, launchChrome, startServer } from './browser.mts';
import { code, Law } from './light-law.ts';
import { grab, prepare, replay } from './replay.ts';
import { shard } from './shard.ts';

const CASES = [
  { name: 'full Moon, naked eye', q: 't=2026-08-28T21:00:00Z&look=moon&fov=30', moon: true },
  { name: 'thin crescent at dusk', q: 't=2026-12-12T14:50:00Z&look=moon&fov=3', moon: true },
  { name: 'full Moon in an eyepiece', q: 't=2026-08-28T22:00:00Z&look=moon&fov=0.8', moon: true },
  { name: 'low Sun', q: 't=2026-06-21T18:20:00Z&az=310&el=3&fov=70', moon: false },
  { name: 'Jupiter', q: 't=2026-01-14T21:00:00Z&look=jupiter&fov=0.05', moon: false },
  { name: 'moonless night', q: 't=2026-08-12T21:30:00Z&az=180&el=35&fov=100', moon: false },
];
/** Codes of 255: half a code of dither, and what float32 and the half-float targets add to it. */
const DITHER = 0.5,
  NUMERIC = 0.25,
  /** The contract's (lab/display/CONTRACT.md): half a code. */
  SAME = 0.5;
const { server, url } = await startServer(5241);
const browser = await launchChrome();
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 360 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await prepare(page);
  await page.goto(`${url}?${CASES[0]!.q}&labels=0&rate=0`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  for (const { name, q, moon } of shard(CASES)) {
    const seen = await grab(page, `${q}&labels=0&rate=0`),
      law = new Law(seen),
      plain = await replay(page, {});
    let worst = 0,
      where = '',
      beyond = 0,
      bias = 0,
      n = 0;
    // Every pixel past 2 M matters more than the sky: all of a coarse grid, and all lines through the middle.
    for (let y = 0; y < seen.height; y++)
      for (let x = 0; x < seen.width; x++) {
        if ((x % 7 || y % 5) && Math.abs(y - seen.height / 2) > 2 && Math.abs(x - seen.width / 2) > 2) continue;
        const want = law.shown(x, y).map(code);
        n++;
        if (law.state(x, y).A > law.whole * 1.001) beyond++;
        for (let c = 0; c < 3; c++) {
          const off = plain[3 * (y * seen.width + x) + c]! - want[c]!;
          bias += off / 3;
          if (Math.abs(off) > worst) {
            worst = Math.abs(off);
            where = `${x}, ${y}: ${want.map((v) => v.toFixed(2)).join(' ')}`;
          }
        }
      }
    console.log(
      `${name}: M ${law.whole.toPrecision(3)} cd/m², ${beyond} of ${n} places on their own; off the law by ${worst.toFixed(3)} at most (${where}), ${(bias / n).toFixed(4)} in the mean`,
    );
    if (!(worst <= DITHER + NUMERIC)) errors.push(`${name}: ${worst.toFixed(3)} codes off the law at ${where}`);
    if (!(Math.abs(bias / n) <= 0.05)) errors.push(`${name}: ${(bias / n).toFixed(3)} codes off the law in the mean`);
    // The canvas and the replay are the same passes.
    const canvas = plain.reduce((a, v, i) => Math.max(a, Math.abs(Math.min(255, Math.max(0, v)) - seen.shown[i]!)), 0);
    if (!(canvas <= 0.75)) errors.push(`${name}: the canvas is ${canvas.toFixed(3)} codes off the replay`);
    if (!moon) continue;
    const differ = (a: Float32Array, b: Float32Array) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i]!)), 0);
    for (const change of [{ toScene: 0.25 }, { toScene: 0.5 }, { toPoints: 0.75 }, { toScene: 1 }, { toPoints: 1 }]) {
      const off = differ(plain, await replay(page, change));
      console.log(`  ${JSON.stringify(change)}: ${off.toFixed(4)}`);
      if (!(off <= SAME))
        errors.push(`${name}: ${JSON.stringify(change)} changes the picture by ${off.toFixed(3)} codes`);
    }
    const [byMoon, bySun] = [
      await replay(page, { point: 'moon' }),
      await replay(page, { point: 'sun', toScene: 1 }),
    ] as const;
    const off = differ(byMoon, bySun);
    console.log(`  the same flux from the Sun's slot: ${off.toFixed(4)}`);
    if (!(off <= SAME)) errors.push(`${name}: the picture depends on who sends the light, by ${off.toFixed(3)} codes`);
    if (!(differ(plain, byMoon) > SAME)) errors.push(`${name}: the replay does not follow the glare`);
  }
} finally {
  await browser.close();
  await server.close();
}
assert.deepEqual(errors, []);
console.log('ok');
