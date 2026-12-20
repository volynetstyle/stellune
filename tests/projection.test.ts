// The camera samples the sky; it does not size it. A body's angle must come back the same from its pixels at every
// field of view, resolution and place in the image, while its size in pixels follows the projection.
import { describe, expect, it } from 'vitest';
import { unit, type Vec3 } from '../src/astro/vec.ts';
import {
  angleBetween,
  angularRadius,
  centrePixelAngle,
  project,
  unproject,
  viewBasis,
  type View,
} from '../src/render/projection.ts';

const DEG = Math.PI / 180;
const MOON_ALPHA = angularRadius(1737.4, 384_400); // mean distance: 0.259°

const RESOLUTIONS: [number, number][] = [
  [640, 480],
  [1280, 720],
  [1920, 1080],
  [900, 1600],
  [3840, 2160],
];
const FOVS = [0.3, 0.8, 2, 10, 30, 60, 75, 100, 150].map((f) => f * DEG);

function direction(azimuth: number, elevation: number): Vec3 {
  return [Math.sin(azimuth) * Math.cos(elevation), Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation)];
}
/** Rotate d by angle a about the axis k (unit), Rodrigues. */
function rotate(d: Vec3, k: Vec3, a: number): Vec3 {
  const c = Math.cos(a),
    s = Math.sin(a),
    kd = k[0] * d[0] + k[1] * d[1] + k[2] * d[2];
  const x: Vec3 = [k[1] * d[2] - k[2] * d[1], k[2] * d[0] - k[0] * d[2], k[0] * d[1] - k[1] * d[0]];
  return [0, 1, 2].map((i) => d[i]! * c + x[i]! * s + k[i]! * kd * (1 - c)) as Vec3;
}

/**
 * The disc's edge measured from the image, as a renderer's pixels would give it: walk the image row through the
 * disc's projected centre, find where the angle to the centre crosses α (bisection in pixel x), and turn the two
 * crossings back into rays. Returns the angle between those rays.
 */
function measuredDiameter(centre: Vec3, alpha: number, view: View, width: number, height: number) {
  const c = project(centre, view, width, height)!;
  const offset = (x: number) => angleBetween(unproject(x, c[1], view, width, height), centre) - alpha;
  const edge = (outward: number) => {
    let inside = c[0],
      outside = c[0];
    while (offset(outside) < 0) outside += outward * Math.max(1e-3, Math.abs(outside - inside) || 1e-3) * 2;
    for (let i = 0; i < 80; i++) {
      const mid = (inside + outside) / 2;
      if (offset(mid) < 0) inside = mid;
      else outside = mid;
    }
    return (inside + outside) / 2;
  };
  const left = edge(-1),
    right = edge(1);
  return {
    angle: angleBetween(unproject(left, c[1], view, width, height), unproject(right, c[1], view, width, height)),
    pixels: right - left,
  };
}

describe('projection', () => {
  it('unproject inverts project at every FOV and resolution', () => {
    for (const [w, h] of RESOLUTIONS) {
      for (const fov of FOVS) {
        const view: View = { azimuth: 1.1, elevation: 0.6, fov };
        for (const [u, v] of [
          [0.5, 0.5],
          [0.1, 0.2],
          [0.93, 0.71],
          [0.0, 1.0],
        ]) {
          const d = unproject(u! * w, v! * h, view, w, h);
          const p = project(d, view, w, h)!;
          expect(Math.hypot(p[0] - u! * w, p[1] - v! * h)).toBeLessThan(1e-6 * w);
        }
      }
    }
  });

  it('places a direction beside the axis to a nanoarcsecond', () => {
    const view: View = { azimuth: 1.1, elevation: 0.6, fov: 0.0025 * DEG },
      { forward, right, up } = viewBasis(view);
    for (const offset of [1e-11, 1e-10, 1e-9, 1e-8, 1e-7])
      for (const turn of [0, 1, 2.5, 4]) {
        const x = offset * Math.cos(turn),
          y = offset * Math.sin(turn);
        const d = unit(forward.map((f, i) => f + x * right[i]! + y * up[i]!) as Vec3);
        const p = project(d, view, 1920, 1080)!,
          pixel = centrePixelAngle(view.fov, 1080);
        expect(Math.hypot((p[0] - 960) * pixel - x, (540 - p[1]) * pixel - y)).toBeLessThan(5e-15);
      }
  });

  it("keeps the Moon's angle at every FOV, resolution and place in the image; only its pixels change", () => {
    const view0: View = { azimuth: 171 * DEG, elevation: 33.5 * DEG, fov: 1 };
    for (const [w, h] of RESOLUTIONS) {
      for (const fov of FOVS) {
        const view = { ...view0, fov };
        const forward = direction(view.azimuth, view.elevation);
        // On the axis, and a third of the way to the corner, where wide projections stretch most.
        const corner = unproject(w * 0.85, h * 0.2, view, w, h);
        const axis = [
          forward[1] * corner[2] - forward[2] * corner[1],
          forward[2] * corner[0] - forward[0] * corner[2],
          forward[0] * corner[1] - forward[1] * corner[0],
        ];
        const n = Math.hypot(...axis);
        const offAxis = rotate(forward, axis.map((a) => a / n) as Vec3, angleBetween(forward, corner) / 3);
        for (const centre of [forward, offAxis]) {
          const { angle, pixels } = measuredDiameter(centre, MOON_ALPHA, view, w, h);
          expect(Math.abs(angle - 2 * MOON_ALPHA)).toBeLessThan(1e-9);
          expect(pixels).toBeGreaterThan(0);
        }
      }
    }
  });

  it('gives the Moon its rectilinear size in pixels, H·tan α / tan(FOV/2), up to 60°', () => {
    // 1080 rows, a 0.5° Moon: 10° → 53.9 px, 20° → 26.7, 30° → 17.6, 45° → 11.4, 60° → 8.2.
    const alpha = 0.25 * DEG;
    for (const [fov, expected] of [
      [10, 53.9],
      [20, 26.7],
      [30, 17.6],
      [45, 11.4],
      [60, 8.2],
    ] as const) {
      const view: View = { azimuth: 0, elevation: 0.5, fov: fov * DEG };
      const { pixels } = measuredDiameter(direction(0, 0.5), alpha, view, 1920, 1080);
      expect(pixels).toBeCloseTo((1080 * Math.tan(alpha)) / Math.tan((fov * DEG) / 2), 6);
      expect(pixels).toBeCloseTo(expected, 1);
    }
  });

  it('wide views shrink the Moon less than a rectilinear camera would, keeping its angle', () => {
    for (const fov of [90, 120]) {
      const view: View = { azimuth: 0, elevation: 0.5, fov: fov * DEG };
      const { pixels } = measuredDiameter(direction(0, 0.5), 0.25 * DEG, view, 1920, 1080);
      expect(pixels).toBeGreaterThan((1080 * Math.tan(0.25 * DEG)) / Math.tan((fov * DEG) / 2));
      expect(pixels).toBeCloseTo((2 * Math.tan(0.25 * DEG)) / centrePixelAngle(fov * DEG, 1080), 1);
    }
  });
});
