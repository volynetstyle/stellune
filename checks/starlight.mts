// The light of every star is in the sky once, whatever is drawn: a part of the sky about the zenith sends the eye as much
// starlight in a wide view, where most stars are only the glow of the Milky Way, as in a narrow one that draws each star
// brighter than 11.5. What is right is summed here from the files alone, star by star and pixel by pixel of the map, through
// air that direct-beam.ts follows on its own. And the sky there stays as bright in every frame of a view that closes in and opens
// again, while the stars of a level take over their light from the glow and give it back (src/render/starTiles.ts).
//   node --experimental-transform-types checks/starlight.mts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tolerance } from '../spec/semantics.ts';
import { pixelCentre } from '../src/astro/healpix.ts';
import { RECORD } from '../src/astro/survey.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { Mat3, Vec3 } from '../src/astro/vec.ts';
import { planck } from '../src/physics/photosphere.ts';
import { S10_RADIANCE } from '../src/physics/sources.ts';
import { BAND_CENTRE_NM, CIE_Y } from '../src/physics/spectralData.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { STARLIGHT } from '../src/render/milkyWayMap.ts';
import type { Options, Place } from '../src/render/state.ts';
import { fromAvif } from '../tools/avif.mts';
import { readSurvey } from '../tools/survey.mts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import { eyeRays } from './direct-beam.ts';

const N = 480;
/** Nights without the Moon, by what stands in the zenith. */
const PLACES = [
  { name: 'Milky Way', scene: 't=2026-07-14T23:20:00Z&lat=-8&lon=0' },
  { name: 'pole of the Galaxy', scene: 't=2026-04-16T23:10:00Z&lat=27&lon=0' },
];
/** Vertical fields, degrees: V < 9 is drawn, V < 10.5, all of the survey; then what the bare eye sees of a wide one. */
const VIEWS = [
  { fov: 100, eye: 0 },
  { fov: 30, eye: 0 },
  { fov: 12, eye: 0 },
  { fov: 60, eye: 1 },
];
/** The part of the sky: full weight at the zenith, none from here on, so that no star stands on an edge. */
const RADIUS = (5 * Math.PI) / 180;
/** The most that the luminance of the sky may be off on the way, of the whole: a step of an 8-bit screen is 3 % or more of a night sky. */
const UNSEEN = 0.01;
const weight = (angle: number) => (angle < RADIUS ? Math.cos((Math.PI * angle) / RADIUS) / 2 + 0.5 : 0);

interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { place: Place; options: Options };
  show(q: string): Promise<void>;
}
const data = `${root}public/data/`;
const survey = readSurvey(`${data}sky/`);
const map = await fromAvif(readFileSync(`${data}milkyway.avif`));

/** S10 of the part, the mean by weight, from the files: the survey's stars and the map, each through the air. */
function expected(place: Place, gcrsToEnu: Mat3, enuToGalactic: Mat3, years: number) {
  // The air dims by colour. Its share of the light in Y, by mired; the zenith's own, for the part is 5° about it.
  const { depth, spread } = eyeRays(place, Math.cos(RADIUS / 2)),
    shares = Array.from({ length: 41 }, (_, i) => {
      const light = BAND_CENTRE_NM.map((nm, b) => planck(nm, 1e6 / (50 + 10 * i)) * CIE_Y[b]!),
        sum = (air: (band: number) => number) => light.reduce((s, y, b) => s + y * air(b), 0);
      return sum((b) => spread[b]! * Math.exp(-depth[b]!)) / sum(() => 1);
    });
  const through = (mired: number) => {
    const x = Math.min(39.999, Math.max(0, (mired - 50) / 10)),
      i = Math.floor(x);
    return shares[i]! + (shares[i + 1]! - shares[i]!) * (x - i);
  };
  const zenith = gcrsToEnu[2],
    up = [0, 1, 2].map((i) => enuToGalactic[i]![2]!) as Vec3;
  let stars = 0,
    behind = 0,
    whole = 0;
  for (const tile of survey.tiles) {
    const c = pixelCentre(tile.order, tile.pixel);
    if (Math.acos(c[0] * zenith[0] + c[1] * zenith[1] + c[2] * zenith[2]) > RADIUS + tile.radius) continue;
    const r = survey.records(tile);
    for (let o = 0; o < r.length; o += RECORD) {
      const u = [0, 1, 2].map((i) => r[o + i]! + years * r[o + 3 + i]!) as Vec3;
      const w = weight(Math.acos((u[0] * zenith[0] + u[1] * zenith[1] + u[2] * zenith[2]) / Math.hypot(...u)));
      if (w) stars += w * 10 ** (-0.4 * (r[o + 7]! - 10)) * through(1e6 / r[o + 8]!);
    }
  }
  const { width: W, height: H } = map,
    { floor, decades, cool } = STARLIGHT;
  for (let y = 0; y < H; y++) {
    const b = (0.5 - (y + 0.5) / H) * Math.PI,
      area = (2 * Math.PI ** 2 * Math.cos(b)) / (W * H);
    if (Math.abs(b - Math.asin(up[2])) > RADIUS) continue;
    for (let x = 0; x < W; x++) {
      const l = (0.5 - (x + 0.5) / W) * 2 * Math.PI;
      const w = weight(
        Math.acos(Math.min(1, Math.cos(b) * (Math.cos(l) * up[0] + Math.sin(l) * up[1]) + Math.sin(b) * up[2])),
      );
      if (!w) continue;
      whole += w * area;
      const at = 4 * (y * W + x),
        mired = 100 * (cool[0] + ((cool[1] - cool[0]) * map.data[at + 1]!) / 255);
      behind += w * area * floor * 10 ** ((decades * map.data[at]!) / 255) * through(mired);
    }
  }
  return { stars: stars / (whole * (180 / Math.PI) ** 2), map: behind / whole };
}

const { server, url } = await startServer(5241);
const browser = await launchChrome();
const errors: string[] = [],
  failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const common =
    'h=0&el=90&az=0&rate=0&terrain=0&labels=0&glare=0&refraction=0&land=field&seeing=0&presentation=native';
  await openSky(page, `${url}?${PLACES[0]!.scene}&${common}&fov=100`);
  for (const place of PLACES) {
    let right: ReturnType<typeof expected> | undefined;
    const nights: number[] = [];
    for (const { fov, eye } of VIEWS) {
      const seen = await page.evaluate(
        async ({ scene, RADIUS, N }) => {
          const app = (window as unknown as { stellune: Runtime }).stellune;
          const read = async (target: 'scene' | 'points') => {
            const [{ data }, a] = await Promise.all([
              app.renderer.readScene(0, 0, N, N, target),
              app.renderer.readAdaptation(),
            ]);
            const exposure = a[target === 'scene' ? 13 : 0]!;
            return Float64Array.from({ length: N * N }, (_, i) => data[4 * i + 1]! / exposure);
          };
          await app.show(scene + '&milkyway=1');
          const points = await read('points'),
            lit = await read('scene');
          const share = Array.from(app.renderer.points.stars.drawnShare);
          await app.show(scene + '&milkyway=0');
          const dark = await read('scene');
          const { pixelAngle, k } = app.renderer.frame.view;
          // Pixels about the axis of the projection ρ = k tan(θ / k), and the solid angle of each.
          let sum = [0, 0, 0],
            whole = 0;
          for (let i = 0; i < N * N; i++) {
            const rho = pixelAngle * Math.hypot((i % N) + 0.5 - N / 2, Math.floor(i / N) + 0.5 - N / 2),
              theta = k * Math.atan(rho / k);
            if (theta >= RADIUS) continue;
            const w =
              (Math.cos((Math.PI * theta) / RADIUS) / 2 + 0.5) *
              ((pixelAngle ** 2 * Math.sin(theta)) / rho / (1 + (rho / k) ** 2));
            whole += w;
            sum = [sum[0]! + w * points[i]!, sum[1]! + w * (lit[i]! - dark[i]!), sum[2]! + w * dark[i]!];
          }
          return {
            stars: sum[0]! / whole,
            glow: sum[1]! / whole,
            night: sum[2]! / whole,
            share,
            place: JSON.parse(JSON.stringify(app.state.place)) as Place,
            gcrsToEnu: app.sky.gcrsToEnu,
            enuToGalactic: app.renderer.frame.lighting.enuToGalactic,
            years: app.sky.yearsSinceJ2000,
          };
        },
        { scene: `${place.scene}&${common}&fov=${fov}&eye=${eye}`, RADIUS, N },
      );
      if (!eye) nights.push(seen.night);
      right ??= expected(seen.place, seen.gcrsToEnu, seen.enuToGalactic, seen.years);
      const S10 = 683 * S10_RADIANCE * CIE_Y.reduce((a, b) => a + b, 0),
        whole = (seen.stars + seen.glow) / S10,
        off = whole / (right.stars + right.map) - 1,
        limit = tolerance('sky.starlight', eye ? 'eye' : undefined);
      console.log(
        `${place.name}, ${fov}°${eye ? ', the eye' : ''}: ${(seen.stars / S10).toFixed(2)} S10 in stars, ${(seen.glow / S10).toFixed(2)} behind them, ` +
          `${whole.toFixed(2)} in all; by the files ${right.stars.toFixed(2)} + ${right.map.toFixed(2)}; ${(100 * off).toFixed(2)} % of ${100 * limit} %; drawn ${seen.share.map((x) => x.toFixed(2)).join(' ')}`,
      );
      if (!(Math.abs(off) < limit)) failures.push(`${place.name}, ${fov}°: ${(100 * off).toFixed(2)} %`);
    }
    const frames = await page.evaluate(
      async ({ scene, RADIUS, N }) => {
        const app = (window as unknown as { stellune: Runtime }).stellune,
          { renderer, sky, state } = app;
        await app.show(scene + '&milkyway=1&fov=40');
        holdFrames(true);
        renderer.fades = true;
        const out: { fov: number; share: number[]; light: number }[] = [];
        for (let i = 0; i < 80; i++) {
          // It closes in for half a second, stays, and opens as fast.
          const way = i < 40 ? Math.min(1, i / 10) : 1 - Math.min(1, (i - 40) / 10),
            fov = 40 * (11 / 40) ** way;
          renderer.render(
            sky,
            { azimuth: 0, elevation: Math.PI / 2, fov: (fov * Math.PI) / 180 },
            state.options,
            0.05,
            1000,
          );
          const { pixelAngle, k } = renderer.frame.view,
            share = Array.from(renderer.points.stars.drawnShare);
          const [points, lit, a] = await Promise.all([
            renderer.readScene(0, 0, N, N, 'points'),
            renderer.readScene(0, 0, N, N, 'scene'),
            renderer.readAdaptation(),
          ]);
          let sum = 0,
            whole = 0;
          for (let i = 0; i < N * N; i++) {
            const rho = pixelAngle * Math.hypot((i % N) + 0.5 - N / 2, Math.floor(i / N) + 0.5 - N / 2),
              theta = k * Math.atan(rho / k);
            if (theta >= RADIUS) continue;
            const w =
              (Math.cos((Math.PI * theta) / RADIUS) / 2 + 0.5) *
              ((pixelAngle ** 2 * Math.sin(theta)) / rho / (1 + (rho / k) ** 2));
            whole += w;
            sum += w * (points.data[4 * i + 1]! / a[0]! + lit.data[4 * i + 1]! / a[13]!);
          }
          out.push({ fov, share, light: sum / whole });
        }
        renderer.fades = false;
        holdFrames(false);
        return out;
      },
      { scene: `${place.scene}&${common}&eye=0`, RADIUS, N },
    );
    const S10 = 683 * S10_RADIANCE * CIE_Y.reduce((a, b) => a + b, 0),
      starlight = S10 * (right!.stars + right!.map),
      sky = nights.reduce((a, b) => a + b, 0) / nights.length + starlight,
      off = frames.map(({ light }) => light / sky - 1),
      worst = off.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0),
      flash = Math.max(...off.slice(1).map((x, i) => Math.abs(x - off[i]!))),
      third = frames.map(({ share }) => share[3]!);
    console.log(
      `${place.name}, 40° to 11° and back in ${frames.length} frames: ${(100 * worst).toFixed(2)} % of the whole sky at most, ` +
        `${(100 * flash).toFixed(2)} % from one to the next, of which ${((100 * starlight) / sky).toFixed(0)} % are stars; ` +
        `the level ${third.map((x) => x.toFixed(2)).join(' ')}`,
    );
    if (!(Math.abs(worst) < UNSEEN)) failures.push(`${place.name}, on its way: ${(100 * worst).toFixed(2)} %`);
    if (third[0] !== 0 || third[39] !== 1 || third[79] !== 0)
      failures.push(`${place.name}: a level does not come or go`);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
  await server.close();
}
