const g = 'shaders/scene.wgsl', t = 'render/scene.ts';
const w = (edits: any) => ({ edits: { [g]: edits } });
const table: any = { [g]: [['const TRANSFER_WIDTH = 4096.0', 'const TRANSFER_WIDTH = 1024.0']], [t]: [['TRANSFER_WIDTH = 4096', 'TRANSFER_WIDTH = 1024']] };
const angles = ['let trueDir = outsideAir(dir, s);', 'let trueDir = tiltUp(dir, -refraction(elevation));'];
const r = process.env.LAB_ROOT ?? '../';
export const variants = {
  'head': {},
  'no Milky Way': w([['if ((frame.flags & FLAG_MILKY_WAY) != 0u) { space', 'if (false) { space']]),
  'no zodiacal': w([['zodiacalS10(trueDir) * S10_LUMINANCE * transferred(s, 0.0)', 'vec4f(0.0)']]),
  'no sky map': w([['colour = skyMap(dir, elevation);', 'colour = vec4f(1e-3);']]),
  'no refraction': w([['let trueDir = outsideAir(dir, s);', 'let trueDir = dir;']]),
  'nothing beyond air': w([['if (dir.z > frame.horizon.w) {', 'if (dir.z > 2.0) {']]),
  'plain ground': w([[/let texel = textureSampleGrad\(landscapeTex[\s\S]*?\)\);\n/, 'let texel = vec4f(0.2, 0.2, 0.2, 1.0);\n']]),
  'constant': w([['  var ground = Ground(vec4f(0.0), 0.0);\n  if ((frame', '  if (!DETAIL) { return Observed(vec4f(1e-3), 1.0, vec3f(0.0)); }\n  var ground = Ground(vec4f(0.0), 0.0);\n  if ((frame']]),
  'no rectangles': { edits: { [t]: [[/this\.probe === ['"]none['"]/, 'true']] } },
  'table 1024': { edits: table },
  'angles': w([angles]),
  'C angles, 1024': { root: r + 'c' }, 'map, 1024': { root: r + 'm' }, 'D map, 4096': { root: r + 'd' },
  'head again': {},
} as any;
