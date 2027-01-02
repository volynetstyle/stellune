// Names over the sky: where they go (src/app/sky/placement.ts), how they look (src/app/sky/tint.ts) and the picture they read
// (src/render/backdrop.ts).
import { describe, expect, it } from 'vitest';
import { createSpot, gap, Layout, offsetInto, SECTORS, type Spot } from '../src/app/sky/placement.ts';
import { contrast, evidence, hueOf, inkInto, saturation, starHue, TEXT, tint } from '../src/app/sky/tint.ts';
import { DEG, type Vec3 } from '../src/astro/vec.ts';
import { planetSpectrumV0 } from '../src/physics/sources.ts';
import { BACKDROP_HEIGHT, BACKDROP_WIDTH, measureInto } from '../src/render/backdrop.ts';
import { projectInto, projection, unproject, unprojectInto } from '../src/render/projection.ts';

const [E, , , W] = [0, 1, 2, 3];
const spot = (width = 40): Spot => Object.assign(createSpot(), { halfWidth: width / 2, halfHeight: 8 });
const box = (s: Spot, x: number, y: number, radius: number) => {
  const [dx, dy] = offsetInto([0, 0], s, radius, s.sector, s.ring, s.slide);
  return [x + dx - s.halfWidth, y + dy - s.halfHeight, x + dx + s.halfWidth, y + dy + s.halfHeight] as const;
};
const light = (s: Spot, mean: (sector: number) => number) => {
  s.measured = true;
  for (let i = 0; i < SECTORS; i++) s.mean[i] = mean(i);
};

describe('placement', () => {
  it('reads to the right of a lone object in an open sky', () => {
    const layout = new Layout(),
      s = spot();
    layout.begin(1000, 600);
    expect(layout.place(s, 500, 300, 0)).toBe(true);
    expect([s.sector, s.ring, s.slide]).toEqual([E, 0, 0]);
  });

  it('keeps every sector, ring and slide clear of the disc it names', () => {
    for (const radius of [0, 3, 40, 300])
      for (const width of [12, 60]) {
        const s = spot(width);
        for (let i = 0; i < SECTORS - 1; i++)
          for (const ring of [0, 1])
            for (const slide of [-1, -0.5, 0, 0.5, 1]) {
              const [x0, y0, x1, y1] = box(Object.assign(s, { sector: i, ring, slide }), 0, 0, radius);
              const distance = Math.hypot(Math.max(x0, 0, -x1), Math.max(y0, 0, -y1));
              expect(distance).toBeGreaterThanOrEqual(gap(radius) - 1e-9);
            }
      }
  });

  it('turns inward at each edge and corner, and stays inside the image', () => {
    for (const [x, y] of [
      [995, 300],
      [5, 300],
      [500, 4],
      [500, 597],
      [995, 5],
      [5, 595],
    ] as const) {
      const layout = new Layout(),
        s = spot();
      layout.begin(1000, 600);
      expect(layout.place(s, x, y, 2)).toBe(true);
      const [x0, y0, x1, y1] = box(s, x, y, 2);
      expect(Math.min(x0, y0, 1000 - x1, 600 - y1)).toBeGreaterThan(0);
    }
  });

  it('never covers another name or a body, and leaves out what does not fit', () => {
    const layout = new Layout(),
      spots = Array.from({ length: 40 }, () => spot(50));
    layout.begin(1000, 600);
    const at = spots.map((_, i) => [480 + 8 * (i % 8), 290 + 8 * Math.floor(i / 8)] as const);
    for (const [x, y] of at) layout.avoid(x, y, 2);
    const boxes = spots.flatMap((s, i) => (layout.place(s, ...at[i]!, 0) ? [box(s, ...at[i]!, 0)] : []));
    expect(boxes.length).toBeGreaterThan(3);
    expect(boxes.length).toBeLessThan(40);
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) expect(a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]).toBe(false);
      for (const [x, y] of at)
        expect(Math.hypot(Math.max(a[0] - x, 0, x - a[2]), Math.max(a[1] - y, 0, y - a[3]))).toBeGreaterThanOrEqual(2);
    });
  });

  it('gives a name that moves a place among those that stay, and moves none of them', () => {
    const layout = new Layout(),
      still = spot(),
      going = spot();
    layout.begin(1000, 600);
    layout.avoid(500, 300, 2);
    layout.place(still, 500, 300, 0);
    layout.keep();
    const [x0, y0, x1, y1] = box(still, 500, 300, 0);
    for (let x = 300; x < 700; x += 3) {
      layout.over();
      layout.avoid(x, 300, 2);
      if (!layout.place(going, x, 300, 0)) continue;
      const [a0, b0, a1, b1] = box(going, x, 300, 0);
      expect(a0 < x1 && a1 > x0 && b0 < y1 && b1 > y0).toBe(false);
    }
    // Where it went, there is room again.
    layout.over();
    expect(layout.place(spot(), 300, 300, 0)).toBe(true);
    expect(box(still, 500, 300, 0)).toEqual([x0, y0, x1, y1]);
  });

  it('moves from the light to the dark side, but not for an evenly bright sky', () => {
    const layout = new Layout(),
      halo = spot(),
      day = spot();
    layout.begin(1000, 600);
    light(halo, (i) => (i >= 3 && i <= 5 ? 0.1 : 0.5));
    layout.place(halo, 500, 300, 10);
    expect(halo.sector).toBe(W);
    layout.begin(1000, 600);
    light(day, () => 0.9);
    expect(layout.place(day, 500, 300, 10)).toBe(true);
    expect(day.sector).toBe(E);
  });

  it('avoids the ground', () => {
    const layout = new Layout((_, y) => y > 300),
      s = spot();
    layout.begin(1000, 600);
    layout.place(s, 500, 298, 0);
    expect(box(s, 500, 298, 0)[3]).toBeLessThanOrEqual(308);
  });

  it('holds its place through small changes and leaves it for a clearly better one', () => {
    const layout = new Layout(),
      s = spot();
    layout.begin(1000, 600);
    layout.place(s, 500, 300, 0);
    for (let n = 0; n < 20; n++) {
      light(s, (i) => (i === E ? 0.1 + 0.08 * (n % 2) : 0.1));
      layout.begin(1000, 600);
      layout.place(s, 500, 300, 0);
      expect(s.sector).toBe(E);
    }
    light(s, (i) => (i === E ? 0.6 : 0.1));
    layout.begin(1000, 600);
    layout.place(s, 500, 300, 0);
    expect(s.sector).not.toBe(E);
  });
});

describe('appearance', () => {
  const channels = (css: string) => css.match(/\d+/g)!.map(Number) as [number, number, number];

  it('takes its hue from the spectrum: cool stars warm, hot stars cold', () => {
    const betelgeuse = starHue(3500),
      vega = starHue(9600);
    expect(betelgeuse[0]).toBeCloseTo(1);
    expect(betelgeuse[2]).toBeLessThan(0.75);
    expect(vega[2]).toBeCloseTo(1);
    expect(vega[0]).toBeLessThan(0.95);
    const neptune = hueOf(planetSpectrumV0('neptune')),
      saturn = hueOf(planetSpectrumV0('saturn'));
    expect(neptune[2] / neptune[0]).toBeGreaterThan(saturn[2] / saturn[0]);
  });

  it('stays nearly monochrome and equally light, whatever the object', () => {
    for (const kelvin of [2500, 3500, 5800, 9600, 30000]) {
      const c = channels(tint(starHue(kelvin), saturation(1 * DEG, 1, 0)));
      expect((Math.max(...c) - Math.min(...c)) / 255).toBeLessThan(0.32);
      expect((0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255).toBeCloseTo(TEXT, 1);
    }
  });

  it('loses colour with the cones and gains it in a close view', () => {
    expect(saturation(60 * DEG, 0, 5)).toBe(0);
    expect(saturation(60 * DEG, 0, 0.4)).toBeGreaterThan(0.1);
    expect(saturation(2 * DEG, 1, 2)).toBeGreaterThan(saturation(60 * DEG, 1, 2));
    expect(saturation(1e-9 * DEG, 1, 2)).toBeLessThanOrEqual(0.35 + 1e-12);
  });

  it('uses the least ink that reads, and an edge only when text alone cannot', () => {
    for (let sky = 0; sky <= 1; sky += 0.05) {
      const [alpha, halo] = inkInto([0, 0], sky, 4);
      const shown = sky + alpha * (TEXT - sky);
      if (halo === 0 && alpha < 0.95) expect(contrast(shown, sky)).toBeCloseTo(4, 3);
      if (halo > 0 && halo < 0.6) expect(contrast(shown, sky * (1 - halo))).toBeCloseTo(4, 3);
      expect(Number.isFinite(alpha + halo)).toBe(true);
    }
    expect(inkInto([0, 0], 0, 4)[0]).toBeLessThan(0.5);
    expect(inkInto([0, 0], 0.4, 4)[0]).toBeGreaterThan(inkInto([0, 0], 0, 4)[0]);
    expect(inkInto([0, 0], 0, 4)[1]).toBe(0);
    expect(inkInto([0, 0], 0.8, 4)[1]).toBeGreaterThan(0);
  });

  it('fades the faint first, and a telescope brings them back', () => {
    expect(evidence(-4, 100, DEG * 60)).toBeGreaterThan(0);
    expect(evidence(1, 100, DEG * 60)).toBe(0);
    expect(evidence(1, 1e-3, DEG * 60)).toBe(1);
    expect(evidence(7.8, 0.05, DEG * 60)).toBe(0);
    expect(evidence(7.8, 0.05, DEG * 1)).toBe(1);
    expect(evidence(1, Infinity, DEG)).toBe(0);
  });
});

describe('backdrop', () => {
  it('pools cell means and deviations, clipped to the picture', () => {
    const cells = new Uint8Array(4 * BACKDROP_WIDTH * BACKDROP_HEIGHT),
      out: [number, number] = [0, 0];
    cells[0] = 255;
    expect(measureInto(out, cells, 0, 0, 2, 1)).toBe(true);
    expect(out[0]).toBeCloseTo(0.5);
    expect(out[1]).toBeCloseTo(0.5);
    expect(measureInto(out, cells, -5, -5, 0.5, 0.5)).toBe(true);
    expect(out[0]).toBeCloseTo(1);
    expect(measureInto(out, cells, -5, 0, -2, 1)).toBe(false);
    expect(measureInto(out, cells, 0, BACKDROP_HEIGHT + 1, 1, BACKDROP_HEIGHT + 3)).toBe(false);
  });

  it('turns pixels into directions without a new array, as unproject does', () => {
    const p: [number, number] = [0, 0],
      out: Vec3 = [0, 0, 0];
    for (const fov of [2, 60, 100, 170]) {
      const view = { azimuth: 1, elevation: 0.4, fov: fov * DEG },
        state = projection(view, 1200, 700);
      for (const [x, y] of [
        [600, 350],
        [10, 20],
        [1100, 600],
      ] as const) {
        expect(unprojectInto(out, state, x, y)).toBe(out);
        expect(out).toEqual(unproject(x, y, view, 1200, 700));
        expect(projectInto(p, state, out)).toBe(true);
        expect(p[0]).toBeCloseTo(x, 6);
        expect(p[1]).toBeCloseTo(y, 6);
      }
    }
  });
});
