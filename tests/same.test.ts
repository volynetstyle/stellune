// The code before the merge of duplicates (old/) and after it: every bit alike.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as vec from '../src/astro/vec.ts';

const load = async (path: string) =>
  [await import(/* @vite-ignore */ `../old/src/${path}`), await import(/* @vite-ignore */ `../src/${path}`)] as any[];
let seed = 1;
const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const between = (a: number, b: number) => a + (b - a) * next();
const any = (): vec.Vec3 => vec.unit([between(-1, 1), between(-1, 1), between(-1, 1)]);
/** Every number by its bits: 0 and −0 differ, as do neighbours. */
const bits = (value: unknown) =>
  JSON.stringify(value, (_, v) => {
    if (typeof v === 'number') return new BigUint64Array(new Float64Array([v]).buffer)[0]!.toString(16);
    return ArrayBuffer.isView(v) ? Array.from(v as Float64Array) : v;
  });

describe.skipIf(!existsSync('old'))('as before', () => {
  it('refraction coordinates', async () => {
    const [a, b] = await load('physics/refraction.ts');
    for (let i = -2000; i <= 102000; i++) {
      const x = i / 1e5,
        e = -2 + 4 * x;
      if (!Object.is(a.refractionElevation(x), b.refractionElevation(x))) throw Error('elevation ' + x);
      if (!Object.is(a.refractionCoordinate(e), b.refractionCoordinate(e))) throw Error('coordinate ' + e);
    }
  });
  it('angle and projection', async () => {
    const [a, b] = await load('render/projection.ts');
    for (let i = 0; i < 1e5; i++) {
      const p = any(),
        q = i % 2 ? any() : vec.unit(vec.add(p, vec.scale(any(), 10 ** between(-12, 0))));
      if (!Object.is(a.angleBetween(p, q), vec.angle(p, q))) throw Error('angle');
      const view = { azimuth: between(-4, 4), elevation: between(-1.5, 1.5), fov: 10 ** between(-6, 0.49) };
      if (bits(a.project(p, view, 1280, 720)) !== bits(b.project(p, view, 1280, 720))) throw Error('project');
    }
  });
  it('photospheres, their cells, spots and moments', async () => {
    const [a, b] = await load('physics/photosphere.ts');
    const [sa, sb] = await load('physics/surface.ts');
    let spotted = 0;
    for (let i = 0; i < 400; i++) {
      const v = between(-1, 12),
        t = between(2600, 12000),
        parallax = 10 ** between(-9, -6),
        days = between(0, 1e4);
      const pa = a.photosphere(a.starFrom(v, t, parallax), i),
        pb = b.photosphere(b.starFrom(v, t, parallax), i);
      expect(bits(pb)).toBe(bits(pa));
      const fa = a.surfaceAt(pa, days),
        fb = b.surfaceAt(pb, days);
      if (fa.spots.length) spotted++;
      expect(sb.spotDepth(fb.spots, days)).toBe(sa.spotDepth(fa.spots, days));
      if (i % 8) continue;
      const d = any(),
        s = any(),
        m = vec.identity();
      expect(bits(sb.shapeInto(sb.createShape(), d, s, m, 0.95, fb, days))).toBe(
        bits(sa.shapeInto(sa.createShape(), d, s, m, 0.95, fa, days)),
      );
    }
    expect(spotted).toBeGreaterThan(20);
  });
  it('the Milky Way map', async () => {
    const [a, b] = await load('render/milkyWayMap.ts');
    const rgba = Uint8Array.from({ length: 4 * 512 * 256 }, () => Math.floor(256 * next()));
    const la = a.milkyWayLevels(rgba, 512, 256),
      lb = b.milkyWayLevels(rgba, 512, 256);
    expect(la.length).toBeGreaterThan(5);
    la.forEach((level: any, i: number) => expect(Buffer.from(lb[i].data.buffer).equals(Buffer.from(level.data.buffer))).toBe(true));
  });
  it('names and tones', async () => {
    const [a, b] = await load('app/sky/tint.ts');
    for (let k = 1000; k < 40000; k += 37) expect(bits(b.starHue(k))).toBe(bits(a.starHue(k)));
    for (let i = 0; i < 20000; i++) {
      const [m, l, f] = [between(-5, 20), 10 ** between(-6, 5), 10 ** between(-9, 0.4)];
      if (!Object.is(a.evidence(m, l, f), b.evidence(m, l, f))) throw Error('evidence');
      const cones = next();
      if (!Object.is(a.saturation(f, cones, m), b.saturation(f, cones, m))) throw Error('saturation');
      const x: [number, number] = [0, 0],
        y: [number, number] = [0, 0];
      const sky = between(-0.2, 1.2);
      a.inkInto(x, sky, 4.5);
      b.inkInto(y, sky, 4.5);
      if (bits(x) !== bits(y)) throw Error('ink');
    }
    const [da, db] = await load('render/display.ts');
    for (let i = 0; i < 20000; i++) {
      const star = { x: between(-200, 1500), y: between(-200, 900), r: between(0, 200) },
        fov = 10 ** between(-9, 0.4);
      if (bits(da.starTone(star, fov, 1280, 720)) !== bits(db.starTone(star, fov, 1280, 720))) throw Error('tone');
    }
    const [na, nb] = await load('astro/designations.ts');
    for (const name of ['Alp-1', 'Alp', 'Ups-12', 'xyz-3', 'b']) expect(nb.bayer(name, 'CMa')).toBe(na.bayer(name, 'CMa'));
  });
});
