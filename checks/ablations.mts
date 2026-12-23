// What each part of the dear passes costs: the same build with one part taken out at a time (ablate.mts). These are
// measurements, not proposals: most of them show a wrong sky. Parts overlap on the GPU, so their times do not add up.
import type { Group, Variant } from './ablate.mts';

const edit =
  (file: string) =>
  (from: string | RegExp, to: string): Variant => ({ edits: { [file]: [[from, to]] } });
const display = edit('shaders/display.wgsl'),
  light = edit('shaders/light.wgsl'),
  points = edit('shaders/points.wgsl'),
  surface = edit('shaders/surface.wgsl');
const scene = edit('shaders/scene.wgsl'),
  meter = edit('shaders/meter.wgsl');
const MONITOR = '1920x1080',
  PHONE = '390x844@3';

export const groups: Record<string, Group> = {
  sky: {
    scenes: ['day-landscape', 'night-wide', 'moonlit'],
    sizes: [MONITOR, PHONE],
    motion: 'relit',
    variants: {
      control: {},
      'tiles behind the ground too': edit('render/sky.ts')('    if (ground) {\n', '    if (false) {\n'),
    },
  },
  display: {
    scenes: ['day-landscape', 'moonlit', 'moon-eyepiece'],
    sizes: [PHONE],
    motion: 'still',
    variants: {
      control: {},
      'one colour': display('let encoded = shown(position.xy);', 'let encoded = vec3f(0.5);'),
      'only reads its targets': display(
        'fn shown(position: vec2f) -> vec3f {',
        'fn shown(position: vec2f) -> vec3f {\n  return (textureLoad(scene, vec2i(position), 0) + textureLoad(points, vec2i(position), 0)).xyz;',
      ),
      'without the points target': light(' + textureLoad(points, at, 0) / pointsUnit', ''),
      'no veil': { query: '&glare=0' },
      'the Moon a point to the veil': light('if (dist >= 8.0 * radius) { return far; }', 'return far;'),
      'one state for every place': display('if (luminance <= 2.0 * whole) {', 'if (true) {'),
      'no chromatic adaptation': { query: '&chromatic=0' },
      'cones always': display('coneChroma(photopic, xyz, display.observer.zw)', '1.0'),
      'root for the transfer function': display(
        'return select(1.055 * pow(c, 1.0 / 2.4) - 0.055, 12.92 * c, c <= 0.0031308);',
        'return sqrt(c);',
      ),
      'no dither': display(
        'let dither = (hash3(vec3f(position.xy, display.frame)) - 0.5) / 255.0;',
        'let dither = 0.0;',
      ),
    },
  },
  stars: {
    scenes: ['night-wide'],
    sizes: [MONITOR, PHONE],
    motion: 'still',
    variants: {
      control: {},
      'no points drawn': points('if (instance.reach > 0.0) { atomicMax', 'if (false) { atomicMax'),
      'one value per sprite': points('let weight = moffatPixel(d, in.profile.z) - in.edge;', 'let weight = 1e-6;'),
      'profile at the centre of the pixel': points(
        'let weight = moffatPixel(d, in.profile.z) - in.edge;',
        'let weight = moffat(dot(d, d), in.profile.z) - in.edge;',
      ),
      'no mask': points('let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;', 'let visibility = 1.0;'),
      'sprites of 3 widths': points('return min(max(r, 3.0 * fwhm), spriteCap(fwhm));', 'return 3.0 * fwhm;'),
    },
  },
  planet: {
    scenes: ['eyepiece'],
    sizes: [MONITOR, PHONE],
    motion: 'still',
    variants: {
      control: {},
      'one value over the disc': surface(/let weight = surfacePixel\(.*\);/, 'let weight = 1e-6;'),
      'no quadrature at the limb': surface('if (z1 <= z0) { return 0.0; }', 'return 0.0;'),
    },
  },
  moon: {
    scenes: ['moon-eyepiece'],
    sizes: [MONITOR, PHONE],
    motion: 'turning',
    variants: {
      control: {},
      'no disc': scene('if (length(seen - frame.moon.direction) < frame.moonToSun.w + margin) {', 'if (false) {'),
      'one limb for all bands': scene(
        'cover[b] = discCoverage(tiltUp(dir, -bend * sBand(frame.dispersion, b)), c, alpha);',
        'cover[b] = 1.0;',
      ),
      'plain shading': scene('let sunTerm = a * lunarShading(q, mu, pixel);', 'let sunTerm = 0.5 * a;'),
      'no fields': scene('DETAIL && i < frame.fieldCount', 'false && i < frame.fieldCount'),
      'no dark clouds': scene('DETAIL && i < frame.screenCount', 'false && i < frame.screenCount'),
      'no Sun': scene('if (length(seen - frame.sun.direction) < frame.sun.angularRadius + margin) {', 'if (false) {'),
    },
  },
  scene: {
    scenes: ['night-wide', 'day-landscape'],
    sizes: [PHONE],
    motion: 'turning',
    variants: {
      control: {},
      'no Milky Way': scene('if ((frame.flags & FLAG_MILKY_WAY) != 0u) { space', 'if (false) { space'),
      'no zodiacal light': scene('zodiacalS10(trueDir) * S10_LUMINANCE * transferred(s, 0.0)', 'vec4f(0.0)'),
      'no sky map': scene('colour = skyMap(dir, elevation);', 'colour = vec4f(1e-3);'),
      'plain ground': scene(
        /let texel = textureSampleGrad\(landscapeTex[\s\S]*?\)\);\n/,
        'let texel = vec4f(0.2, 0.2, 0.2, 1.0);\n',
      ),
      'nothing beyond the air': scene('if (dir.z > frame.horizon.w) {', 'if (dir.z > 2.0) {'),
      'one colour': scene(
        '  var ground = Ground(vec4f(0.0), 0.0);\n  if ((frame',
        '  if (!DETAIL) { return Observed(vec4f(1e-3), 1.0, vec4f(0.0)); }\n  var ground = Ground(vec4f(0.0), 0.0);\n  if ((frame',
      ),
    },
  },
  meter: {
    scenes: ['eyepiece', 'moon-eyepiece'],
    sizes: [PHONE],
    motion: 'still',
    variants: {
      control: {},
      'without the points target': meter(' + pixelSum(pointsFrame, first, end) * pointsUnit', ''),
      'without the Moon': meter('if (meter.lunar > 0.5) { sum', 'if (false) { sum'),
      'one sample a cell': meter(
        'for (var y = first.y; y < end.y; y += 2u) { for (var x = first.x; x < end.x; x += 2u) {',
        'for (var y = first.y; y < end.y; y += 200u) { for (var x = first.x; x < end.x; x += 200u) {',
      ),
    },
  },
};
