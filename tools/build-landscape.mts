// The landscapes Stellune stands in, each built from its source into public/data/landscapes/<id>.webp + <id>.json
// (tools/landscape/output.mts). Stellune lights the ground itself, so a landscape gives only what belongs to the place:
// the albedo of the ground, its coverage of each direction (the sky is cut out along the real horizon) and where
// north is. The app picks one by the observer's region (src/app/landscapes.ts) and loads only that one.
//
//   pnpm data:landscape <id> [--from <file or unzipped package directory>] [--debug <dir>]
//
// Sources are pinned by digest. Only CC0, public domain or Stellune's own (MIT) are used: nothing that asks for
// attribution, share-alike or non-commercial use.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromHdr } from './landscape/hdr.mts';
import { writeLandscape, type Band } from './landscape/output.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = `${root}public/data/landscapes`;

interface Credit { title: string; author: string; license: string; url: string }
type Source =
  | { kind: 'hdr'; credit: Credit; file: string; sha256: string; site: { latitude: number; longitude: number }; taken: number; north: string; albedo: string }
  | { kind: 'flat'; credit: Credit; albedo: [number, number, number]; note: string };

const SOURCES: Record<string, Source> = {
  // Namaqualand, South Africa, under a moonless sky: starlight and airglow only, a soft light from everywhere above.
  // 8192 × 4096 Radiance RGBE, linear Rec. 709, equirectangular (tools/landscape/hdr.mts).
  rogland: {
    kind: 'hdr',
    credit: { title: 'Rogland Clear Night', author: 'Greg Zaal (Poly Haven)', license: 'CC0', url: 'https://polyhaven.com/a/rogland_clear_night' },
    file: 'rogland_clear_night_8k.hdr', sha256: '95149afb3246c34e4b25cb987dea090d28e91f5e3d7fe72b5d290ea76bab0589',
    site: { latitude: -29.68232655273397, longitude: 17.949190420193943 },
    // Poly Haven's date_taken (1693948920) is the local time (SAST, UTC+2) written as UTC: the stars put the exposure
    // two hours earlier. Only precession uses it, to well under 0.01°.
    taken: Date.UTC(2023, 8, 5, 21, 22, 0),
    north: 'stars in the photograph', albedo: 'the photograph’s own sky irradiance',
  },
  // Flat ground to the mathematical horizon, for regions without a photographed landscape. Visible-band albedo.
  field: {
    kind: 'flat', albedo: [0.05, 0.09, 0.04], note: 'grass',
    credit: { title: 'Flat field', author: 'Stellune', license: 'MIT', url: '' },
  },
  snowfield: {
    kind: 'flat', albedo: [0.94, 0.95, 0.96], note: 'old snow of a polar plateau',
    credit: { title: 'Flat snow', author: 'Stellune', license: 'MIT', url: '' },
  },
};

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const id = args[0];
const source = id ? SOURCES[id] : undefined;
if (!id || !source) throw new Error(`Usage: build-landscape.mts <${Object.keys(SOURCES).join('|')}> [--from <path>] [--debug <dir>]`);
const from = arg('--from'), debug = arg('--debug');
if (debug) mkdirSync(debug, { recursive: true });

let band: Band;
let meta: Record<string, unknown>;
if (source.kind === 'hdr') {
  if (!from) throw new Error(`--from <${source.file}>`);
  const bytes = readFileSync(from);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== source.sha256) throw new Error(`Unexpected source digest ${digest}`);
  band = await fromHdr(bytes, source.site, source.taken, `${root}public/data/stars.bin`, debug);
  meta = {
    source: { ...source.credit, files: { [source.file]: source.sha256 }, site: source.site, taken: new Date(source.taken).toISOString() },
    method: { north: source.north, albedo: source.albedo }, fit: band.fit,
  };
} else {
  // 1024 × 512 for the sphere: covered below 0°, one albedo.
  const W = 1024, H = W / 2;
  const albedo = new Float32Array(W * H * 3), coverage = new Float32Array(W * H);
  for (let y = H / 2; y < H; y++) for (let x = 0; x < W; x++) {
    coverage[y * W + x] = 1;
    albedo.set(source.albedo, (y * W + x) * 3);
  }
  band = { W, firstRow: 0, north: 0, albedo, coverage };
  meta = { source: { ...source.credit }, method: { north: 'none (flat)', albedo: source.note } };
}
await writeLandscape(OUT, id, band, meta, debug);
