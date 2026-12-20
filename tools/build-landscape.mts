// The landscapes Stellune stands in, each built from its source into public/data/landscapes/<id>.avif + <id>.json
// (tools/landscape/output.mts). Stellune lights the ground itself, so a landscape gives only what belongs to the place:
// the albedo of the ground, its coverage of each direction (the sky is cut out along the real horizon) and where
// north is. The app picks one by the observer's region (src/app/landscapes.ts) and loads only that one.
//
//   pnpm data:landscape <id> [--from <file or unzipped package directory>] [--debug <dir>]
// The sources, checked by digest: pnpm data:sources (tools/fetch-sources.mts) → .cache/sources.
//
// Sources are pinned by digest. Landscapes are replaceable, so only public domain, CC0 or Stellune's own (MIT) are
// used (public/data/licenses.json).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromHdr } from './landscape/hdr.mts';
import { writeLandscape, type Band } from './landscape/output.mts';
import { fromStellarium } from './landscape/stellarium.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = `${root}public/data/landscapes`;

interface Credit {
  title: string;
  author: string;
  license: string;
  url: string;
}
type Source =
  | {
      kind: 'hdr';
      credit: Credit;
      file: string;
      sha256: string;
      site: { latitude: number; longitude: number };
      taken: number;
      north: string;
      albedo: string;
    }
  | {
      kind: 'stellarium';
      credit: Credit;
      files: Record<string, string>;
      site: { latitude: number; longitude: number };
      taken?: string;
      white: number;
      paintedGround?: boolean;
      north: string;
      albedo: string;
    }
  | { kind: 'flat'; credit: Credit; albedo: [number, number, number]; note: string };

const SOURCES: Record<string, Source> = {
  // Namaqualand, South Africa, under a moonless sky: starlight and airglow only, a soft light from everywhere above.
  // 8192 × 4096 Radiance RGBE, linear Rec. 709, equirectangular (tools/landscape/hdr.mts).
  rogland: {
    kind: 'hdr',
    credit: {
      title: 'Rogland Clear Night',
      author: 'Greg Zaal (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/rogland_clear_night',
    },
    file: 'rogland_clear_night_8k.hdr',
    sha256: '95149afb3246c34e4b25cb987dea090d28e91f5e3d7fe72b5d290ea76bab0589',
    site: { latitude: -29.68232655273397, longitude: 17.949190420193943 },
    // Poly Haven's date_taken (1693948920) is the local time (SAST, UTC+2) written as UTC: the stars put the exposure
    // two hours earlier. Only precession uses it, to well under 0.01°.
    taken: Date.UTC(2023, 8, 5, 21, 22, 0),
    north: 'stars in the photograph',
    albedo: 'the photograph’s own sky irradiance',
  },
  // A lane by the shore at Grand-Barachois, New Brunswick, Canada, 2011-07-16 21:02 local time: grass, hedges,
  // houses, the Northumberland Strait. Package Grand-Barachois from the stellarium-data releases.
  grandbarachois: {
    kind: 'stellarium',
    credit: {
      title: 'Grand-Barachois',
      author: 'Pierre Bédard',
      license: 'public domain',
      url: 'https://stellarium.org/landscapes.html',
    },
    files: {
      'landscape.ini': 'cf7b4d1a513c0d4292c30d8a473db0f9e854ade714ddbd1984c7bef0f4739a42',
      'GBR1.png': 'd344b462383b6ab64577f6e917286c3cb24ba2aa929272da38a45c625c519707',
      'GBR2.png': '54e50f78a23af67636a503c8650c162bae1988eddbd487ae09dc3974b6f585d9',
      'GBR3.png': '43580b4eeb560658b9b92948a6c59e18b8306cd0fa0215010045943cd85a96dd',
      'GBR4.png': '2b1ccb11678193691f2bc89f4855ee9a6b60edfa2d986620b2ce901ad0674508',
      'GBR5.png': '5f28538d932b371071c06201eac6da8632ebd2800b48d5cf489ecee47722edf9',
      'GBR6.png': '58bfd56f643f444bc7ba2b3304c79ca30687a0d419a1b6318dc90b3f74f669dc',
      'GBR7.png': 'a97c51d96f7830df8fd2915360449894b6b72125fbb5b99b33b32fe2d5a1863c',
      'GBR8.png': '552e99bfc85cb5a57086cccef48db8d646315542480d6c7c932deb99ac03be9d',
      'GBRG.png': '1d38afe165c1b8dcf48ff42ab5606d7df894fb42e9ae05c3c75ebf93207e0737',
    },
    site: { latitude: 46 + 13 / 60 + 22.278 / 3600, longitude: -(64 + 21 / 60 + 50.8212 / 3600) },
    taken: '2011-07-16T21:02 local',
    // White fences and siding: white paint. The ground disc of the package is one flat grey.
    white: 0.8,
    paintedGround: true,
    north: 'the package (decor_angle_rotatez −60)',
    albedo: 'white anchor: white paint 0.8',
  },
  // Flat ground to the mathematical horizon, for regions without a photographed landscape. Visible-band albedo.
  field: {
    kind: 'flat',
    albedo: [0.05, 0.09, 0.04],
    note: 'grass',
    credit: { title: 'Flat field', author: 'Stellune', license: 'MIT', url: '' },
  },
  snowfield: {
    kind: 'flat',
    albedo: [0.94, 0.95, 0.96],
    note: 'old snow of a polar plateau',
    credit: { title: 'Flat snow', author: 'Stellune', license: 'MIT', url: '' },
  },
};

// AVIF colour quality per landscape: the lowest at which every error against the pixels before encoding (RMS and
// max per channel, sRGB and linear, 8 × 8 luma SSIM over covered blocks) is no worse than the lossy WebP the
// landscapes were first stored as (q 90, sharp YUV 4:2:0, lossless α). Grand-Barachois: 1.75 → 1.33 MB, RMS
// 1.92 → 1.77, max 66 → 36. Rogland, a night photograph whose grain AVIF smooths at lower quality (SSIM sets its
// floor): 8.70 → 7.93 MB, RMS 4.59 → 3.71, max 127 → 48, SSIM 0.9876 → 0.9880. The flat ones are one colour, now
// within 1 code of it (the WebP within 2).
const QUALITY: Record<string, number> = { rogland: 75, grandbarachois: 72, field: 72, snowfield: 72 };

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const id = args[0];
const source = id ? SOURCES[id] : undefined;
if (!id || !source)
  throw new Error(`Usage: build-landscape.mts <${Object.keys(SOURCES).join('|')}> [--from <path>] [--debug <dir>]`);
const from = arg('--from'),
  debug = arg('--debug');
if (debug) mkdirSync(debug, { recursive: true });

let band: Band;
let meta: Record<string, unknown>;
if (source.kind === 'hdr') {
  if (!from) throw new Error(`--from <${source.file}>`);
  const bytes = readFileSync(from);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== source.sha256) throw new Error(`Unexpected source digest ${digest}`);
  band = await fromHdr(bytes, source.site, source.taken, `${root}public/data/sky/`, debug);
  meta = {
    source: {
      ...source.credit,
      files: { [source.file]: source.sha256 },
      site: source.site,
      taken: new Date(source.taken).toISOString(),
    },
    method: { north: source.north, albedo: source.albedo },
    fit: band.fit,
  };
} else if (source.kind === 'stellarium') {
  if (!from) throw new Error('--from <unzipped package directory>');
  band = await fromStellarium(from, source.files, source.white, { paintedGround: source.paintedGround });
  meta = {
    source: {
      ...source.credit,
      files: source.files,
      site: source.site,
      ...(source.taken ? { taken: source.taken } : {}),
    },
    method: { north: source.north, albedo: source.albedo, whiteScale: band.whiteScale },
  };
} else {
  // 1024 × 512 for the sphere: covered below 0°, one albedo.
  const W = 1024,
    H = W / 2;
  const albedo = new Float32Array(W * H * 3),
    coverage = new Float32Array(W * H);
  for (let y = H / 2; y < H; y++)
    for (let x = 0; x < W; x++) {
      coverage[y * W + x] = 1;
      albedo.set(source.albedo, (y * W + x) * 3);
    }
  band = { W, firstRow: 0, north: 0, albedo, coverage };
  meta = { source: { ...source.credit }, method: { north: 'none (flat)', albedo: source.note } };
}
await writeLandscape(OUT, id, band, meta, QUALITY[id]!, debug);
