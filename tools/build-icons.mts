// The app icons and the install dialog's pictures (public/icons), from public/mark.svg and the built site.
//   pnpm build && pnpm data:icons
import { mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { preview } from 'vite';
import { launchChrome, root } from '../checks/browser.mts';

const out = root + 'public/icons/',
  background = '#07090d';
mkdirSync(out, { recursive: true });
const mark = readFileSync(root + 'public/mark.svg');

/** `share`: how much of the side the mark takes. A maskable icon keeps it inside the central circle of 80 %. */
async function icon(name: string, size: number, share: number) {
  const side = Math.round(size * share);
  const drawn = await sharp(mark, { density: (72 * side) / 48 })
    .resize(side, side)
    .png()
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 3, background } })
    .composite([{ input: drawn }])
    .png({ compressionLevel: 9 })
    .toFile(out + name);
}
await icon('192.png', 192, 0.8);
await icon('512.png', 512, 0.8);
await icon('maskable.png', 512, 0.56);
await icon('apple.png', 180, 0.72);

const server = await preview({ preview: { port: 5187, host: '127.0.0.1' } });
const browser = await launchChrome();
try {
  for (const [name, width, height, scale, scene] of [
    ['wide', 1280, 720, 1, 't=2026-08-12T21:30:00Z&az=180&el=28&fov=75&rate=0&lines=1'],
    ['narrow', 390, 844, 2, 't=2026-08-12T21:30:00Z&az=185&el=30&fov=95&rate=0'],
  ] as const) {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: scale,
      serviceWorkers: 'block',
    });
    await page.addInitScript(() => localStorage.setItem('stellune-camera-used', '1'));
    await page.goto(server.resolvedUrls!.local[0]! + 'sky/?' + scene);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 180000,
    });
    await page.waitForTimeout(1500);
    await sharp(await page.screenshot())
      .webp({ quality: 82 })
      .toFile(`${out}${name}.webp`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
