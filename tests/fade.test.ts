import { expect, it } from 'vitest';
import { DEG, identity, matmul, mul, rotX, rotZ, transpose, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { createSight, FADE_TIME, moved, shareAfter, sightInto, turnInto } from '../src/render/fade.ts';
import { projection, projectInto, unproject, type View } from '../src/render/projection.ts';

const [WIDTH, HEIGHT] = [640, 360];
const view = (azimuth: number, elevation: number, fov: number): View => ({
  azimuth: azimuth * DEG,
  elevation: elevation * DEG,
  fov: fov * DEG,
});

/** As fade.wgsl: where the last picture shows what is at a pixel now. */
function read(turn: Mat3, now: View, last: View, x: number, y: number) {
  // The camera looks north along the axes that `turn` starts from, and those that it ends in.
  const axes = (dir: Vec3): Vec3 => [dir[0], dir[2], dir[1]];
  const level = { azimuth: 0, elevation: 0 },
    out: [number, number] = [0, 0];
  const ray = axes(unproject(x, y, { ...level, fov: now.fov }, WIDTH, HEIGHT));
  return projectInto(out, projection({ ...level, fov: last.fov }, WIDTH, HEIGHT), axes(mul(turn, ray)))
    ? out
    : undefined;
}

it.each([
  ['turns', view(180, 10, 70), view(184, 7, 70)],
  ['turns wide', view(20, 40, 130), view(350, 60, 130)],
  ['zooms', view(90, 30, 80), view(91, 30, 55)],
  ['in an eyepiece', view(200, 45, 0.01), view(200.001, 45.002, 0.009)],
])('finds in the last picture what stands on the ground and what moves with the stars: %s', (_, last, now) => {
  const then = matmul(rotX(0.7), rotZ(1.1)),
    sky = matmul(rotX(1e-4), then);
  const from = sightInto(createSight(), projection(last, WIDTH, HEIGHT), then),
    to = sightInto(createSight(), projection(now, WIDTH, HEIGHT), sky);
  for (const withStars of [false, true]) {
    const turn = turnInto(identity(), to, from, withStars);
    for (const [x, y] of [
      [320, 180],
      [100, 300],
      [600, 20],
    ] as const) {
      const seen = unproject(x, y, now, WIDTH, HEIGHT),
        was = withStars ? mul(then, mul(transpose(sky), seen)) : seen;
      const at: [number, number] = [0, 0];
      const shown = projectInto(at, projection(last, WIDTH, HEIGHT), was),
        found = read(turn, now, last, x, y);
      expect(!!found).toBe(shown);
      if (!found) continue;
      expect(found[0]).toBeCloseTo(at[0], 3);
      expect(found[1]).toBeCloseTo(at[1], 3);
      // The way of any pixel is about as long as is said, or shorter.
      expect(Math.hypot(at[0] - x, at[1] - y) / (HEIGHT / 2)).toBeLessThan(
        3 * moved(turn, to, from, WIDTH / HEIGHT) + 1e-6,
      );
    }
  }
});

it('sees no motion where there is none, and all of it where the camera has turned round', () => {
  const at = (v: View) => sightInto(createSight(), projection(v, WIDTH, HEIGHT), identity());
  const here = at(view(30, 20, 60)),
    behind = at(view(210, 0, 60)),
    ahead = at(view(30, 0, 60));
  const far = (a: typeof here, b: typeof here) => moved(turnInto(identity(), a, b, false), a, b, WIDTH / HEIGHT);
  expect(far(here, here)).toBeLessThan(1e-12);
  expect(far(ahead, behind)).toBe(Infinity);
});

it('lets the last picture go evenly at any rate of frames, and to the end', () => {
  const after = (seconds: number, hz: number) => {
    let share = 1;
    for (let i = 0; i < Math.round(seconds * hz); i++) share = shareAfter(share, 1 / hz, false);
    return share;
  };
  for (const hz of [20, 30, 60, 120]) {
    expect(after(FADE_TIME, hz)).toBeCloseTo(Math.exp(-1), 10);
    expect(after(1.5, hz)).toBe(0);
  }
  // A frame that comes late takes no more of it than one at 20 a second, and the first no more than one at 60.
  expect(shareAfter(1, 0.25, false)).toBe(shareAfter(1, 1 / 20, false));
  expect(shareAfter(1, 0.25, true)).toBe(shareAfter(1, 1 / 60, false));
  expect(shareAfter(1, 1 / 120, true)).toBe(shareAfter(1, 1 / 120, false));
});
