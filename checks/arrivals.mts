// What comes late comes in softly: a landscape, a map, the stars of a tile, the air of another place (src/render/fade.ts).
// The last picture gives way to the new one, and stands where it belongs while the camera or the sky turns; at the end
// nothing is left of it. Each frame is drawn twice, with the fade and without it, and compared with what the pictures without it
// make in Float64. And a landscape that is compressed between the frames, in portions of any size, is the one that is
// compressed at once, to the last bit (src/render/landscape.ts).
//   node --experimental-strip-types checks/arrivals.mts [fade] [portions]
import assert from 'node:assert/strict';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Landscape } from '../src/render/landscape.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import { named } from './shard.ts';

const [WIDTH, HEIGHT] = [320, 200];
/** Steps of the display that a channel of a pixel may be off: the last picture is read between texels in 8 bits. */
const OFF = 3;
/** What the wrong picture is off by at least, somewhere. */
const WRONG = 25;

interface Scope {
  stellune: {
    renderer: RenderState;
    sky: Sky;
    state: { options: Options; utcMs: number };
    show(query: string): Promise<void>;
  };
}
/** What the check reaches into. */
interface Inner {
  arrived: boolean;
  landscape: Landscape;
  display: { frameIndex: number };
  fade: { pipeline?: unknown; pictures: unknown[] };
}
interface Case {
  name: string;
  query: string;
  /** Azimuth, elevation and field in degrees, and what they change by with a frame: the field by a factor. */
  view: [number, number, number];
  by: [number, number, number];
  /** The frames in which another landscape has come. */
  comes: number[];
  /** The sky turns, and the view holds nothing but sky. */
  sky?: boolean;
}
const DAY = 't=2026-06-21T09:30:00Z&land=field&labels=0&rate=0',
  NIGHT = 't=2026-08-12T22:30:00Z&land=field&labels=0&rate=0';
const CASES: Case[] = [
  { name: 'a view at rest', query: DAY, view: [180, 5, 70], by: [0, 0, 1], comes: [1] },
  { name: 'one after another', query: DAY, view: [180, 5, 70], by: [0, 0, 1], comes: [1, 4, 6] },
  { name: 'a wide view that turns', query: DAY, view: [150, 10, 110], by: [1.5, 0.4, 1], comes: [1, 8] },
  { name: 'a view that turns and closes in', query: DAY, view: [200, 3, 58], by: [-0.7, 0.1, 0.97], comes: [1] },
  { name: 'stars in an eyepiece', query: NIGHT, view: [180, 45, 1], by: [0, 0, 1], comes: [1], sky: true },
];

/** Runs in the page. For every frame: the share that is left, how far it is from the pictures that make it, and how far
 *  that would be with the last picture left where it was. */
async function play({ query, view, by, comes, sky }: Case) {
  const { stellune } = window as unknown as Scope,
    { renderer, state } = stellune,
    inner = renderer as unknown as Inner,
    { device, surface, fade } = renderer;
  const module = (name: string) => import(/* @vite-ignore */ '/src/' + name);
  const { projection, projectInto, unprojectInto } = (await module(
      'render/projection.ts',
    )) as typeof import('../src/render/projection.ts'),
    { shareAfter } = (await module('render/fade.ts')) as typeof import('../src/render/fade.ts'),
    { loadLandscape } = (await module('render/landscape.ts')) as typeof import('../src/render/landscape.ts'),
    { mulInto, mulTransposeInto } = (await module('astro/vec.ts')) as typeof import('../src/astro/vec.ts');
  const DEG = Math.PI / 180,
    FRAMES = 36,
    STEP = 1 / 20;
  const at = (n: number): View => ({
    azimuth: (view[0] + n * by[0]) * DEG,
    elevation: (view[1] + n * by[1]) * DEG,
    fov: view[2] * by[2] ** n * DEG,
  });
  holdFrames(false);
  await stellune.show(`${query}&az=${view[0]}&el=${view[1]}&fov=${view[2]}`);
  // Half a minute of the sky, in steps of 5 s, as the app observes it.
  const skies = [stellune.sky];
  for (let i = 0; sky && i < 6; i++) {
    state.utcMs += 5000;
    while (stellune.sky.instant.utcMs !== state.utcMs) await new Promise(requestAnimationFrame);
    skies.push(stellune.sky);
  }
  holdFrames(true);
  await device.queue.onSubmittedWorkDone();

  // The two grounds are kept, and so are the pictures: a canvas cannot be read.
  const keep = (land: Landscape) => {
    land.texture.destroy = land.horizon.destroy = () => undefined;
    return land;
  };
  const lands = [
    keep(inner.landscape),
    keep(await loadLandscape(device, 'snowfield', new AbortController().signal)),
  ] as const;
  const { width, height } = surface.canvas,
    bytesPerRow = Math.ceil((width * 4) / 256) * 256;
  const picture = device.createTexture({
    size: [width, height],
    format: surface.format,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const { context } = surface,
    own = context.getCurrentTexture;
  context.getCurrentTexture = () => picture;
  const draw = async (n: number, dt: number) => {
    renderer.render(skies[Math.min(n, skies.length - 1)]!, at(n), state.options, dt, 1000);
    const buffer = device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: picture }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(buffer.getMappedRange()).slice();
    buffer.destroy();
    return bytes;
  };
  /** The same frames, with the last picture over them or without it: the eye, the dither and the clock are the same. */
  const run = async (fades: boolean) => {
    renderer.fades = false;
    fade.forget();
    inner.display.frameIndex = 0;
    renderer.setLandscape(lands[0]);
    renderer.readapt();
    for (let i = 0; i < 3; i++) await draw(0, 1);
    renderer.fades = fades;
    const pictures = [await draw(0, STEP)];
    let which = 0;
    for (let n = 1; n <= FRAMES; n++) {
      if (comes.includes(n)) renderer.setLandscape(lands[(which = 1 - which)]!);
      pictures.push(await draw(n, STEP));
    }
    const over = !renderer.fading && !inner.fade.pictures.length;
    renderer.fades = false;
    return { pictures, over };
  };
  renderer.fades = true;
  await draw(0, STEP);
  for (let i = 0; i < 1000 && !inner.fade.pipeline; i++) await new Promise((r) => setTimeout(r, 10));
  if (!inner.fade.pipeline) throw new Error('The program of the fade is not compiled');
  const plain = await run(false),
    soft = await run(true);
  context.getCurrentTexture = own;

  /** The part of the last picture that is seen `n` frames after it was kept, from what is around the place. */
  const out: { share: number; off: number; still: number; rest: number }[] = [];
  let kept = 0,
    share = 0;
  for (let n = 1; n <= FRAMES; n++) {
    const first = comes.includes(n);
    if (first) {
      kept = n - 1;
      share = 1;
    }
    share = shareAfter(share, STEP, first);
    const last = soft.pictures[kept]!,
      now = plain.pictures[n]!,
      shown = soft.pictures[n]!;
    const from = projection(at(kept), width, height),
      to = projection(at(n), width, height),
      then = skies[Math.min(kept, skies.length - 1)]!.gcrsToEnu,
      turned = skies[Math.min(n, skies.length - 1)]!.gcrsToEnu;
    const dir: [number, number, number] = [0, 0, 0],
      star: [number, number, number] = [0, 0, 0],
      place: [number, number] = [0, 0];
    let off = 0,
      still = 0;
    /** How far it is from the picture of the sky alone. */
    let rest = 0;
    for (let i = 0; i < shown.length; i++) rest = Math.max(rest, Math.abs(shown[i]! - now[i]!));
    for (let y = 0; y < height && share; y++)
      for (let x = 0; x < width; x++) {
        unprojectInto(dir, to, x + 0.5, y + 0.5);
        if (sky) mulInto(dir, then, mulTransposeInto(star, turned, dir));
        const seen = projectInto(place, from, dir),
          // Half heights to the edge of the last picture. It is faded out on the first 0.05 of them.
          inside = seen ? Math.min(place[0], width - place[0], place[1], height - place[1]) / (height / 2) : -Infinity;
        const i = y * bytesPerRow + 4 * x,
          moved = Math.hypot(place[0] - x - 0.5, place[1] - y - 0.5) > 0.05;
        if (moved && inside > 0 && inside < 0.06) continue;
        const px = Math.max(0, Math.min(width - 1, place[0] - 0.5)),
          py = Math.max(0, Math.min(height - 1, place[1] - 0.5));
        const x0 = Math.floor(px),
          y0 = Math.floor(py),
          x1 = Math.min(width - 1, x0 + 1),
          y1 = Math.min(height - 1, y0 + 1),
          fx = px - x0,
          fy = py - y0;
        for (let c = 0; c < 3; c++) {
          const texel = (u: number, v: number) => last[v * bytesPerRow + 4 * u + c]!;
          const old =
            (texel(x0, y0) * (1 - fx) + texel(x1, y0) * fx) * (1 - fy) +
            (texel(x0, y1) * (1 - fx) + texel(x1, y1) * fx) * fy;
          const made = inside > 0 ? old * share + now[i + c]! * (1 - share) : now[i + c]!,
            fixed = last[i + c]! * share + now[i + c]! * (1 - share);
          off = Math.max(off, Math.abs(shown[i + c]! - made));
          still = Math.max(still, Math.abs(shown[i + c]! - fixed));
        }
      }
    out.push({ share, off, still, rest });
  }
  picture.destroy();
  renderer.setLandscape(lands[0]);
  return { frames: out, over: soft.over };
}

/** Runs in the page: a landscape whose blocks are made at once, and between the frames in portions of any size. */
async function portions() {
  const id = 'rogland',
    { renderer } = (window as unknown as Scope).stellune,
    { device } = renderer;
  holdFrames(true);
  const { loadLandscape, destroyLandscape } = (await import(
    /* @vite-ignore */ '/src/render/' + 'landscape.ts'
  )) as typeof import('../src/render/landscape.ts');
  const { createTexture } = device;
  // Only those that can be read tell what is in them.
  device.createTexture = function (d) {
    return createTexture.call(this, d.label === 'landscape' ? { ...d, usage: d.usage | GPUTextureUsage.COPY_SRC } : d);
  };
  const read = async ({ texture }: Landscape) => {
    const sums: string[] = [];
    for (let level = 0; level < texture.mipLevelCount; level++) {
      const across = Math.ceil(Math.max(1, texture.width >> level) / 4),
        down = Math.ceil(Math.max(1, texture.height >> level) / 4),
        bytesPerRow = Math.ceil((across * 16) / 256) * 256;
      const buffer = device.createBuffer({
        size: bytesPerRow * down,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture, mipLevel: level }, { buffer, bytesPerRow }, [4 * across, 4 * down]);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const digest = await crypto.subtle.digest('SHA-256', buffer.getMappedRange().slice(0));
      buffer.destroy();
      sums.push([...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''));
    }
    return sums;
  };
  const { signal } = new AbortController(),
    asked = [1, 3, 7, 50, 128, 20];
  let turns = 0,
    units = 0,
    beyond = 0;
  const started = performance.now(),
    whole = await loadLandscape(device, id, signal),
    atOnce = performance.now() - started;
  const parts = await loadLandscape(device, id, signal, async (give) => {
    const most = asked[turns++ % asked.length]!,
      given = give(most);
    units += given;
    beyond = Math.max(beyond, given - most);
    await device.queue.onSubmittedWorkDone();
  });
  const [a, b] = [await read(whole), await read(parts)];
  const { format, bytes } = parts;
  destroyLandscape(whole);
  destroyLandscape(parts);
  return { a, b, format, bytes, same: bytes === whole.bytes, turns, units, beyond, atOnce };
}

const wanted = named.length ? named : ['fade', 'portions'];
const { server, url } = await startServer(5253);
const browser = await launchChrome();
const errors: string[] = [];
const open = async (query: string) => {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // Without its program the picture changes at once, and that is only a warning.
    if ((m.type() === 'error' || m.type() === 'warning') && !benign(m.text())) errors.push(m.text());
  });
  await openSky(page, `${url}?${query}`);
  return page;
};
try {
  if (wanted.includes('fade')) {
    const page = await open(CASES[0]!.query);
    for (const c of CASES) {
      const { frames, over } = await page.evaluate(play, c).finally(() => assert.deepEqual(errors, []));
      const fading = frames.filter(({ share }) => share > 0),
        off = Math.max(...fading.map((f) => f.off)),
        still = Math.max(...fading.map((f) => f.still));
      console.log(
        `${c.name.padEnd(34)} ${fading.length} frames of ${frames.length} change, ${off.toFixed(1)} steps off at most, ` +
          `${still.toFixed(1)} from a last picture that stands still`,
      );
      assert.ok(off <= OFF, `${c.name}: ${off} steps off`);
      if (c.by[0] || c.sky) assert.ok(still > WRONG, `${c.name}: this check does not see where the last picture is`);
      // Before anything has come, and after the last of it, the picture is that of the sky alone.
      assert.ok(over && frames.length > fading.length, `${c.name}: it goes on`);
      assert.ok(
        // Stars are added in any order, in half floats.
        frames.every(({ share, rest }) => share > 0 || rest <= (c.sky ? 1 : 0)),
        `${c.name}: something is left of the last picture`,
      );
      // The same stars stand under those of the last picture.
      assert.ok(c.sky || fading[0]!.rest > WRONG, `${c.name}: the new picture comes at once`);
    }
    await page.close();
  }
  if (wanted.includes('portions'))
    for (const textures of ['bc7', 'astc']) {
      const page = await open(DAY + (textures === 'astc' ? '&textures=astc' : ''));
      const made = await page.evaluate(portions);
      console.log(
        `${made.format}: ${made.units.toFixed(0)} units in ${made.turns} portions, at most ${made.beyond.toFixed(1)} more than asked for; at once ${(made.atOnce / 1000).toFixed(1)} s`,
      );
      assert.ok(made.format.startsWith(textures), made.format);
      assert.deepEqual(made.b, made.a);
      assert.ok(made.same && made.a.length > 5);
      // The smallest part is a band of the image, or two columns of the workgroups of a level.
      assert.ok(made.beyond <= 2, `${made.beyond} units more than asked for`);
      await page.close();
    }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
console.log('ok');
