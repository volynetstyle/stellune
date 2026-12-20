import { describe, expect, it } from 'vitest';
import { bands, observe, type Layer } from '../spec/observation.ts';
import { tolerance } from '../spec/semantics.ts';
import { compareLinear, rectilinear, reduce2, type LinearImage } from '../checks/linear-image.ts';

const exact = tolerance('observation.linear');
const flux = bands((i) => i + 1);
const cell = { x: 0.04, y: -0.07, dx: 0.25, dy: 0.33, radiance: flux };
const layers: Layer[] = [
  { distance: 3, emission: [cell, { x: 0.155, y: 0.072, flux }] },
  { distance: 2, depth: () => bands((i) => (i === 11 ? Math.log(2) : 0)) },
  { distance: 1, emission: [{ x: -0.33, y: 0.41, flux }] },
];
function capture(n: number, scene = layers): LinearImage {
  return { width: n, height: n, channels: 16, q: observe(scene, { x: 0, y: 0, width: n, height: n, pitch: 1 / n }) };
}

describe('M0 linear detector controls', () => {
  it('covers a face of the unit cube at two resolutions and different storage exposures', () => {
    const face = (n: number, exposure: number) =>
      rectilinear(n, n, 2 / n, exposure, new Float64Array(n * n * 4).fill(3 * exposure));
    const a = face(8, 0.25),
      b = reduce2(face(16, 4));
    const m = compareLinear(a, b);
    // Six faces cover 4π. A centre-pixel approximation to dΩ fails here.
    expect(Math.abs(m.actual / (2 * Math.PI) - 1)).toBeLessThan(exact);
    expect(m.l1).toBeLessThan(exact);
    expect(m.shift).toBeLessThan(exact);
  });

  it('checks absolute S16 totals independently of the reduction and separates foreground from background', () => {
    const coarse = capture(12),
      fine = reduce2(capture(24));
    for (let c = 0; c < 16; c++) {
      const m = compareLinear(coarse, fine, c);
      const sum = (c + 1) * (1 + (1 + 0.25 * 0.33) * (c === 11 ? 0.5 : 1));
      expect(Math.abs(m.actual / sum - 1)).toBeLessThan(exact);
      expect(m.l1).toBeLessThan(exact);
      expect(m.shift).toBeLessThan(exact);
    }
  });

  it('detects a missing screen and a reversed depth order confined to a single band', () => {
    const reference = capture(12);
    for (const scene of [
      layers.filter((l) => l.distance !== 2),
      layers.map((l) => ({ ...l, distance: 4 - l.distance })),
    ]) {
      const mutant = reduce2(capture(24, scene));
      expect(compareLinear(mutant, reference, 10).l1).toBeLessThan(exact);
      expect(compareLinear(mutant, reference, 11).l1).toBeGreaterThan(exact);
    }
  });

  it('rejects common gain error even when the two grids agree', () => {
    const wrong = layers.map((l) =>
      l.distance === 1 ? { ...l, emission: [{ x: -0.33, y: 0.41, flux: bands((i) => 2 * flux[i]!) }] } : l,
    );
    const a = capture(12, wrong);
    expect(compareLinear(a, reduce2(capture(24, wrong))).l1).toBeLessThan(exact);
    expect(compareLinear(a, capture(12)).flux).toBeGreaterThan(exact);
  });

  it('detects a shift and a symmetric blur even when total and block centroid agree for the blur', () => {
    const impulse = (...q: number[]): LinearImage => ({ width: 3, height: 1, channels: 1, q: Float64Array.from(q) });
    const ref = impulse(0, 4, 0);
    const shifted = compareLinear(impulse(0, 0, 4), ref, 0);
    const blurred = compareLinear(impulse(1, 2, 1), ref, 0);
    expect(shifted).toMatchObject({ flux: 0, shift: 1, l1: 2 });
    expect(blurred).toMatchObject({ flux: 0, shift: 0, l1: 1 });
  });

  it('keeps half a cell at the edge and exposes a mutant that renormalizes clipped light', () => {
    const edge = capture(8, [{ distance: 1, emission: [{ ...cell, x: 0.5, y: 0, dy: 0.25 }] }]);
    const wrong = { ...edge, q: edge.q.map((x) => 2 * x) };
    expect(compareLinear(wrong, edge, 0)).toMatchObject({ reference: 1 / 32, flux: 1, shift: 0 });
  });

  it('fails closed on missing pixels, singular exposure, invalid values, and incompatible grids', () => {
    const ref = capture(4);
    expect(() => rectilinear(2, 2, 1, 0, new Float32Array(16))).toThrow();
    expect(() => rectilinear(2, 2, 1, 1, new Float32Array(15))).toThrow();
    expect(() => reduce2(capture(3))).toThrow();
    expect(() => compareLinear(ref, capture(6))).toThrow();
    for (const bad of [NaN, Infinity, -1]) {
      const q = ref.q.slice();
      q[0] = bad;
      expect(() => compareLinear({ ...ref, q }, ref)).toThrow();
    }
    const dark = capture(4, []);
    expect(compareLinear(ref, dark)).toMatchObject({ flux: null, l1: null, shift: null });
    expect(compareLinear(ref, dark).absoluteL1).toBeGreaterThan(0);
  });
});
