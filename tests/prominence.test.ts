// Which stars have a name in a closer view (src/app/sky/prominence.ts).
import { describe, expect, it } from 'vitest';
import { apart, Prominence } from '../src/app/sky/prominence.ts';
import { DEG, dot, type Vec3 } from '../src/astro/vec.ts';

/** Stars spread evenly over the sphere, their magnitudes in no order. */
const COUNT = 3000;
const stars = Array.from({ length: COUNT }, (_, i) => {
  const z = 1 - (2 * (i + 0.5)) / COUNT,
    a = i * Math.PI * (3 - Math.sqrt(5)),
    r = Math.sqrt(1 - z * z);
  return { u: [r * Math.cos(a), r * Math.sin(a), z] as Vec3, v: 6 * Math.sqrt(((i * 7919) % COUNT) / COUNT) };
});
const all = (here: (row: number) => boolean = () => true) =>
  new Prominence(COUNT, (row, out) => {
    if (!here(row)) return undefined;
    [out[0], out[1], out[2]] = stars[row]!.u;
    return stars[row]!.v;
  });
const learned = (p: Prominence, revision = 1) => {
  let frames = 1;
  while (!p.learn(revision)) frames++;
  return frames;
};
const angle = (a: number, b: number) => Math.acos(Math.min(1, dot(stars[a]!.u, stars[b]!.u)));
const LOOK: Vec3 = [1, 0, 0];

describe('names of stars in a closer view', () => {
  const p = all();
  learned(p);
  const at = (reach: number, distance: number, look = LOOK) => [...p.choose([], look, reach * DEG, distance * DEG)];

  it('are of the brightest around, and so stand apart', () => {
    const rows = at(40, 8);
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows)
      for (let other = 0; other < COUNT; other++)
        if (other !== row && angle(row, other) < 8 * DEG) expect(stars[other]!.v).toBeGreaterThanOrEqual(stars[row]!.v);
    rows.forEach((a, i) => {
      for (const b of rows.slice(i + 1)) expect(angle(a, b)).toBeGreaterThanOrEqual(8 * DEG - 1e-9);
    });
    const v = rows.map((row) => stars[row]!.v);
    expect(v).toEqual([...v].sort((a, b) => a - b));
  });

  it('only become more on the way in', () => {
    let before = at(180, 40);
    for (const distance of [20, 10, 6, 3]) {
      const now = at(180, distance);
      expect(now.length).toBeGreaterThan(before.length);
      expect(now).toEqual(expect.arrayContaining(before));
      before = now;
    }
  });

  it('do not depend on where the view is turned', () => {
    const turned: Vec3 = [Math.cos(0.1), Math.sin(0.1), 0],
      both = (row: number) => dot(stars[row]!.u, LOOK) > Math.cos(0.4) && dot(stars[row]!.u, turned) > Math.cos(0.4);
    const reach = 0.4 / DEG;
    expect(at(reach, 6).filter(both)).toEqual(at(reach, 6, turned).filter(both));
  });

  it('are the same whatever the order in which the stars arrive', () => {
    let odd = false;
    const late = all((row) => odd || row % 2 === 0);
    // A part of them a frame, and no names from the first parts.
    expect(late.learn(1)).toBe(false);
    expect(late.choose([], LOOK, 1, 0.1)).toEqual([]);
    expect(learned(late)).toBeGreaterThan(1);
    odd = true;
    learned(late, 2);
    expect(late.choose([], LOOK, 1, 0.1)).toEqual(p.choose([], LOOK, 1, 0.1));
  });

  it('come in with the zoom, about as many on every screen', () => {
    const phone = [390, 844] as const,
      desk = [1920, 1080] as const;
    expect(apart(70 * DEG, ...phone, 1e-3)).toBe(Infinity);
    expect(p.choose([], LOOK, 1, Infinity)).toEqual([]);
    for (const [w, h] of [phone, desk]) {
      const pixel = (fov: number) => (fov * DEG) / h;
      let before = Infinity;
      for (const fov of [59, 50, 40, 30, 10, 1]) {
        const now = apart(fov * DEG, w, h, pixel(fov));
        expect(now).toBeLessThan(before);
        before = now;
      }
      const radius = apart(10 * DEG, w, h, pixel(10)) / pixel(10),
        names = (w * h) / (Math.PI * radius ** 2);
      expect(names).toBeGreaterThan(8);
      expect(names).toBeLessThan(40);
    }
  });
});
