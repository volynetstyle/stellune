// The same picture with less work: each variant is an edit of this build, timed against it and compared pixel by pixel
// (checks/ablate.mts, --picture). On the software GPU of CI: how much less work, not how many milliseconds of a real GPU.
//   pnpm bench:parts lab/flatten/parts.mts --group day --picture
import type { Group, Variant } from '../../checks/ablate.mts';

const edits = (...all: [file: string, from: string | RegExp, to: string][]): Variant => ({
  edits: all.reduce<Record<string, [string | RegExp, string][]>>((files, [file, from, to]) => {
    (files[file] ??= []).push([from, to]);
    return files;
  }, {}),
});
const SCENE = 'shaders/scene.wgsl',
  POINTS = 'shaders/points.wgsl';

/** The azimuth and the elevation of a pixel are found once, for the ground and for the sky. */
const once = edits(
  [SCENE, 'fn skyMap(dir: vec3f, e: f32) -> vec4f {', 'fn skyMap(az: f32, e: f32) -> vec4f {'],
  [SCENE, '  var az = atan2(dir.x, dir.y);\n  if (az < 0.0) { az += 2.0 * PI; }\n  let s = sign(e)', '  let s = sign(e)'],
  [
    SCENE,
    'fn landscape(dir: vec3f, ddx: vec3f, ddy: vec3f) -> Ground {',
    'fn landscape(dir: vec3f, az: f32, e: f32, ddx: vec3f, ddy: vec3f) -> Ground {',
  ],
  [SCENE, '  var az = atan2(dir.x, dir.y);\n  if (az < 0.0) { az += 2.0 * PI; }\n  // Above the highest', '  // Above the highest'],
  [SCENE, '(frame.landscape.x - asin(clamp(dir.z, -1.0, 1.0))) / span', '(frame.landscape.x - e) / span'],
  [
    SCENE,
    '  var ground = Ground(vec4f(0.0), 0.0);\n  if ((frame.flags & FLAG_TERRAIN) != 0u) { ground = landscape(dir, ddx, ddy); }',
    `  var azimuth = atan2(dir.x, dir.y);
  if (azimuth < 0.0) { azimuth += 2.0 * PI; }
  let elevation = asin(clamp(dir.z, -1.0, 1.0));
  var ground = Ground(vec4f(0.0), 0.0);
  if ((frame.flags & FLAG_TERRAIN) != 0u) { ground = landscape(dir, azimuth, elevation, ddx, ddy); }`,
  ],
  [
    SCENE,
    '    let elevation = asin(clamp(dir.z, -1.0, 1.0));\n    colour = skyMap(dir, elevation);',
    '    colour = skyMap(azimuth, elevation);',
  ],
);
/** Light from beyond the air only where the sky is not as bright as by day. */
const dark = edits(
  [
    SCENE,
    'var space = zodiacalS10(trueDir) * S10_LUMINANCE * transferred(s, 0.0);',
    'var space = vec4f(0.0);\n        if (colour.y < 200.0) {\n        space = zodiacalS10(trueDir) * S10_LUMINANCE * transferred(s, 0.0);',
  ],
  [SCENE, '{ space += milkyWayLight(galactic, trueDir, ddx, ddy, s); }', '{ space += milkyWayLight(galactic, trueDir, ddx, ddy, s); }\n        }'],
);
/** Every texel of the sky map with every new sky, and nobody asks which are in view. */
const whole = edits([
  'render/sky.ts',
  /const \{ visible \} = this,\s*all = visibleTiles\(camera, visible\);/,
  'const { visible } = this, all = TILE_COUNT; ground = undefined; for (let i = 0; i < all; i++) visible[i] = i;',
]);
/** The distance from the star before the mask is read. */
const near = edits(
  [POINTS, '  let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;\n  if (visibility <= 0.0) { discard; }\n', ''],
  [
    POINTS,
    '  if (dot(d, d) >= reach * reach) { discard; }\n',
    '  if (dot(d, d) >= reach * reach) { discard; }\n  let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;\n  if (visibility <= 0.0) { discard; }\n',
  ],
);
/** Eight corners around a star instead of four. */
const octagons = edits(
  ['render/points.ts', /new Uint32Array\(\[6, 0/, 'new Uint32Array([18, 0'],
  [
    POINTS,
    '  out.position = corner(v, inst.centre, inst.reach);\n  out.profile',
    `  let n = select(0u, v / 3u + v % 3u, v % 3u > 0u);
  let turn = (f32(n) + 0.5) * 0.25 * PI;
  let at = inst.centre + inst.reach * 1.0825 * vec2f(cos(turn), sin(turn));
  out.position = vec4f(at.x / pf.resolution.x * 2.0 - 1.0, 1.0 - at.y / pf.resolution.y * 2.0, 0.0, 1.0);
  out.profile`,
  ],
);

const scene = { control: {}, 'angles once': once, 'beyond the air in the dark': dark, 'the whole map': whole };
const group = (name: string, size: string, motion: Group['motion'], variants: Record<string, Variant>): Group => ({
  scenes: [name],
  sizes: [size],
  motion,
  variants,
});
export const groups: Record<string, Group> = {
  day: group('day-landscape', '390x844', 'relit', scene),
  moonlit: group('moonlit', '390x844', 'relit', scene),
  night: group('night-wide', '640x360', 'relit', scene),
  stars: group('night-wide', '640x360', 'still', { control: {}, 'distance first': near, octagons }),
};
