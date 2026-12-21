// The Float64 reference of moon.eclipseShadow (spec/eclipse.ts) judged on its own: an analytic overlap, its convergence
// and the properties every shadow has. The producer is judged against it elsewhere.
import { describe, expect, it } from 'vitest';
import { shadowReference, SOLID_EARTH, type ShadowGeometry } from '../spec/eclipse.ts';

const AU = 149597870.7,
  MOON_KM = 384400;
const SPHERE = { equatorialKm: 6371, polarKm: 6371 };
/** The Sun on +x, the point behind the Earth at offset y from the axis, the pole along +z unless given. */
const behind = (y: number, z = 0, pole: [number, number, number] = [0, 0, 1]): ShadowGeometry => ({
  point: [-MOON_KM, y, z],
  sun: [AU, 0, 0],
  earth: [0, 0, 0],
  pole,
});

/**
 * A uniform Sun behind a spherical Earth of 6371 km: S = 1 − the overlap of two spherical caps over the solar cap
 * (Tovchigrechko & Vakser 2001, eq. 3), evaluated with 50 digits (mpmath) because in double precision the formula
 * loses some 1e-7 to cancellation. Offsets y in km from the shadow axis, the point 384 400 km behind the Earth.
 */
const CAPS: readonly (readonly [number, number])[] = [
  [4800, 0.0256885608197],
  [5400, 0.186697893393],
  [6300, 0.498853500324],
  [7200, 0.798288401134],
  [7800, 0.950048838288],
];

describe('moon.eclipseShadow reference', () => {
  it('a uniform Sun behind a spherical Earth: the overlap of two spherical caps', () => {
    for (const [y, expected] of CAPS) {
      const s = shadowReference(behind(y), SPHERE, { intensity: () => 1 })[6]!;
      expect(Math.abs(s - expected), `y ${y}`).toBeLessThan(1e-9);
    }
  });

  it('converges: doubling the nodes and samples moves no band by more than 1e-7 across the penumbra', () => {
    for (let y = 4400; y <= 8400; y += 125) {
      const coarse = shadowReference(behind(y, 900), SOLID_EARTH, { nodes: 48, samples: 128 });
      const fine = shadowReference(behind(y, 900), SOLID_EARTH, { nodes: 96, samples: 256 });
      for (let b = 0; b < 16; b++) expect(Math.abs(coarse[b]! - fine[b]!), `y ${y} band ${b}`).toBeLessThan(1e-7);
    }
  });

  it('is 1 outside the penumbra, 0 in the umbra, and falls monotonically between', () => {
    expect(shadowReference(behind(9000)).every((s) => s === 1)).toBe(true);
    expect(shadowReference(behind(0)).every((s) => s === 0)).toBe(true);
    expect(shadowReference(behind(4000)).every((s) => s === 0)).toBe(true);
    let last = 0;
    for (let y = 4400; y <= 8400; y += 200) {
      const s = shadowReference(behind(y))[6]!;
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
  });

  it('the deep penumbra keeps the reddened limb of the Sun', () => {
    // Just outside the umbra only a sliver of the limb remains: the red share is larger than the blue.
    const s = shadowReference(behind(4750));
    expect(s[0]!).toBeGreaterThan(0);
    expect(s[15]! / s[0]!).toBeGreaterThan(1.1);
  });

  it('the oblate Earth casts a narrower shadow across its pole than across its equator', () => {
    // At the same distance from the axis, a point toward the pole sees more of the Sun than one in the equator.
    const equator = shadowReference(behind(5000, 0))[6]!;
    const toPole = shadowReference(behind(0, 5000))[6]!;
    expect(toPole).toBeGreaterThan(equator);
    // A pole along the shadow axis leaves a circular silhouette of the equatorial radius.
    const along = shadowReference(behind(0, 5000, [1, 0, 0]))[6]!;
    const across = shadowReference(behind(5000, 0, [1, 0, 0]))[6]!;
    expect(Math.abs(along - across)).toBeLessThan(1e-9);
  });
});
