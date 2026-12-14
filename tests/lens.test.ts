import { expect, it } from 'vitest';
import { cross, solveLens } from '../src/physics/lens.ts';

const images = solveLens(cross);

it('recovers CASTLES offsets relative to G in arcsec west and north', () => {
  expect(images).toHaveLength(4);
  for (const [x,y] of [[-.075,-.939],[.598,.758],[-.710,.271],[.791,-.411]] as const)
    expect(Math.min(...images.map(p => Math.hypot(p.west-x, p.north-y)))).toBeLessThan(.016);
});

it('magnifies by the differential image/source area ratio', () => {
  const h = 1e-6;
  function derivative(axis: 'west' | 'north') {
    const plus = solveLens({ ...cross, [axis]: cross[axis]+h });
    const minus = solveLens({ ...cross, [axis]: cross[axis]-h });
    return plus.map((p,i) => ({
      x: (p.west-minus[i]!.west)/(2*h), y: (p.north-minus[i]!.north)/(2*h),
    }));
  }
  const dx = derivative('west'), dy = derivative('north');
  const areas = dx.map((p,i) => p.x*dy[i]!.y - p.y*dy[i]!.x);
  expect(areas.filter(a => a < 0)).toHaveLength(2);
  images.forEach((p,i) => expect(p.gain).toBeCloseTo(Math.abs(areas[i]!), 6));
});

it('orders relative arrivals B, A, D, C and yields one image far outside the caustic', () => {
  const ordered = [...images].sort((a,b) => a.delay-b.delay);
  expect(ordered.map(p => Math.round(p.delay / 3600))).toEqual([0,3,9,22]);
  expect(ordered.map(p => Math.round(p.west*10))).toEqual([6,-1,8,-7]);
  expect(solveLens({ ...cross, west: 5 })).toHaveLength(1);
});
