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
import { createReadStream, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromDaylight, type Outline } from './landscape/daylight.mts';
import { fromHdr } from './landscape/hdr.mts';
import { decodeExr, decodeRgbe } from './landscape/images.mts';
import { writeLandscape, type Band } from './landscape/output.mts';
import { fromStellarium } from './landscape/stellarium.mts';

/** A file may be longer than Node reads at once. */
async function sha256(path: string) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part as Uint8Array);
  return hash.digest('hex');
}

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
      kind: 'daylight';
      credit: Credit;
      file: string;
      sha256: string;
      site: { latitude: number; longitude: number };
      taken: string;
      /** True azimuth of the left edge of the photograph, degrees from north toward east, and how it was found. */
      azimuth: number;
      north: string;
      outline: Outline;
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
  // Dry grass on a hillside at Ludwikowice Kłodzkie, Sudetes, Poland, December.
  ludwikowice: {
    kind: 'daylight',
    credit: {
      title: 'Ludwikowice Farmland',
      author: 'Grzegorz Wronkowski (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/ludwikowice_farmland',
    },
    file: 'ludwikowice_farmland_8k.hdr',
    sha256: '65607458b52aa618585bef4e8a633296c1f65338992beb65def26c3608b34313',
    site: { latitude: 50.615057414248554, longitude: 16.46248755817499 },
    taken: '2025-12-10',
    azimuth: 347.3,
    north: 'the far skyline against terrain heights',
    outline: {
      step: { luminance: 0.15, colour: 0.25 },
      edge: { luminance: 0.09, colour: 0.1 },
      floor: -1,
      openings: 0.8,
    },
  },
  // A hilltop above the same valley in October: meadow, mixed forest, villages.
  autumnhill: {
    kind: 'daylight',
    credit: {
      title: 'Autumn Hill View',
      author: 'Grzegorz Wronkowski (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/autumn_hill_view',
    },
    file: 'autumn_hill_view_8k.hdr',
    sha256: '5c688a1ea64fc444d2ebf9221418e4fadceb46e68cb156d45e9de4ca752c7cff',
    site: { latitude: 50.63623164234267, longitude: 16.501002567121166 },
    taken: '2025-10-21T14:02Z',
    azimuth: 15.8,
    north: 'the far skyline against terrain heights',
    outline: { step: { luminance: 0.15, colour: 0.25 }, floor: -1, openings: 0.8 },
  },
  // A mown meadow above Spaichingen, Swabian Jura, Germany, September; spruces stand close by.
  spaichingen: {
    kind: 'daylight',
    credit: {
      title: 'Spaichingen Hill',
      author: 'Andreas Mischok (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/spaichingen_hill',
    },
    file: 'spaichingen_hill_8k.hdr',
    sha256: 'af88262d7cd5951b8c808314d754a6d0e411229ab7e76a5feb8bf05e3579551b',
    site: { latitude: 48.08539924280088, longitude: 8.744318783365332 },
    taken: '2021-09-04',
    azimuth: 50.5,
    north: 'the Sun’s height (50.0°) and the far skyline against terrain heights (51.0°)',
    outline: {
      step: { luminance: 0.15, colour: 0.25 },
      edge: { luminance: 0.06, colour: 0.08 },
      floor: [
        [0, 0.9],
        [45, 0.9],
        [46, 11],
        [50, 10.7],
        [52, 10.3],
        [55.5, 10.2],
        [56, 0.9],
      ],
      openings: 0.8,
    },
  },
  // Dry grassland and tracks near Pilgrim’s Rest, Mpumalanga, South Africa, May. Rays of the Sun’s flare lie on the slope under it.
  rollinghills: {
    kind: 'daylight',
    credit: {
      title: 'Rolling Hills',
      author: 'Dimitrios Savva, Jarod Guest (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/rolling_hills',
    },
    file: 'rolling_hills_8k.hdr',
    sha256: '99697774a5d842190c64b4280b918ecf2a40ad1501b3b8691e5d7d827229db46',
    site: { latitude: -24.8912, longitude: 30.7544 },
    taken: '2021-05-28',
    azimuth: 82.9,
    north: 'the Sun’s height, in the evening',
    outline: {
      step: { luminance: 0.15, colour: 0.25 },
      edge: { luminance: 0.06, colour: 0.08 },
      floor: -1,
      openings: 0.8,
    },
  },
  // Bracken and gorse on Ticknock above Dublin Bay, Ireland, winter. The floor is the edge of the sea.
  ticknock: {
    kind: 'daylight',
    credit: {
      title: 'Ticknock 04',
      author: 'Savva Zakharov (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/ticknock_04',
    },
    file: 'ticknock_04_8k.hdr',
    sha256: '9e1550c186ebe622d7ca8753417c54d060723d6b9e1271a0f283d83b9ab0cbc3',
    site: { latitude: 53.246948, longitude: -6.236076 },
    taken: '2026-02-01',
    azimuth: 308,
    north: 'Killiney Hill and Howth on the horizon',
    outline: { step: { luminance: 0.15, colour: 0.25 }, floor: -0.75, openings: 0.5 },
  },
  // Fields and a dirt road near Nysa, Poland, October; the Jeseníky on the horizon.
  pilgrim: {
    kind: 'daylight',
    credit: {
      title: 'Pilgrim Farmland October Sun',
      author: 'Grzegorz Wronkowski (Open HDRI)',
      license: 'CC0',
      url: 'https://openhdri.org/h/pilgrim-farmland-october-sun',
    },
    file: 'pilgrim-farmland-october-sun_16K.exr',
    sha256: '6054a7306ab4f34b3b6abf5abc53e3f9c5c3976dd29164830902cd6d58c7a0bd',
    site: { latitude: 50.36309908033262, longitude: 17.33896220823335 },
    taken: '2025-10-19T09:29Z',
    azimuth: 304,
    north: 'the far skyline against terrain heights; the Sun at the stated minute gives 305.5°, its height 302.2°',
    outline: {
      step: { luminance: 0.15, colour: 0.25 },
      edge: { luminance: 0.15, colour: 0.2 },
      floor: -1,
      openings: 0,
    },
  },
  // A meadow under Pisztyk hill, Sudetes, Poland, in January: patches of old snow. The snow is as bright as the sky, so the floor follows the skyline.
  pisztyk: {
    kind: 'daylight',
    credit: {
      title: 'Pisztyk',
      author: 'Grzegorz Wronkowski (Poly Haven)',
      license: 'CC0',
      url: 'https://polyhaven.com/a/pisztyk',
    },
    file: 'pisztyk_8k.hdr',
    sha256: 'f1c3482edb649249725f4285c2a650b46d53023ba02583eed96a5cb8082122bc',
    site: { latitude: 50.6192, longitude: 16.44075 },
    taken: '2025-01-06T07:56Z',
    azimuth: 282.3,
    north: 'the Sun, whose height agrees with the stated minute',
    outline: {
      step: { luminance: 0.15, colour: 0.25 },
      floor: [
        [0, 0.25],
        [6.7, 0.28],
        [9, 0.05],
        [11, 0.2],
        [13.4, 0],
        [15.2, 0.1],
        [18.7, 0.25],
        [20.1, -0.1],
        [25.2, 0],
        [27.9, -0.25],
        [30, -0.1],
        [32, 0],
        [66, 0],
        [68, -1],
        [79, -1],
        [84.8, -0.75],
        [86.2, -0.15],
        [88, 0.3],
        [90, 0.35],
        [92.2, 0.6],
        [98, 0.45],
        [107.8, 0.8],
        [112.3, 0.48],
        [114.5, 0.45],
        [118, 0.95],
        [123.5, 1.15],
        [126.8, 1.05],
        [131.3, 0.5],
        [133.1, 0],
        [135, 0.1],
        [139.5, 0.3],
        [142.8, 0.5],
        [148, 0.8],
        [151.7, 0.55],
        [154.6, 0.1],
        [157.8, 0.2],
        [161, -0.1],
        [166.3, -0.6],
        [167.4, -0.35],
        [171.8, -0.07],
        [177.4, -0.2],
        [180, 0.1],
        [182.7, 0.05],
        [186.7, -0.25],
        [192, -0.25],
        [204, 0],
        [206.8, 0.55],
        [211.2, 0.95],
        [214.6, 1.1],
        [225, 1.1],
        [240, 1],
        [245, 0.8],
        [249.5, 0.4],
        [251.8, 0.65],
        [254.7, 0.45],
        [262, 0.6],
        [270, 0.7],
        [275.4, 1.2],
        [285.6, 1.55],
        [297.2, 1.5],
        [302, 2],
        [308, 1.6],
        [311.3, 1.1],
        [314, 0.3],
        [315, 0.35],
        [318.3, 0.1],
        [324, -0.05],
        [330.6, 0.45],
        [335, 0.8],
        [339.5, 0.8],
        [344, 0.35],
        [349.8, -0.15],
        [351.8, -0.35],
        [355.2, -0.25],
        [358.5, 0.1],
      ],
      openings: 0.6,
    },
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
const QUALITY: Record<string, number> = { rogland: 75 };
const USUAL_QUALITY = 72;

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
} else if (source.kind === 'daylight') {
  if (!from) throw new Error(`--from <${source.file}>`);
  const digest = await sha256(from);
  if (digest !== source.sha256) throw new Error(`Unexpected source digest ${digest}`);
  // 16K is averaged to the 8K of the others.
  const image = from.endsWith('.exr') ? decodeExr(from, 2) : decodeRgbe(readFileSync(from));
  band = await fromDaylight(image, source.azimuth, source.outline, debug);
  meta = {
    source: {
      ...source.credit,
      files: { [source.file]: source.sha256 },
      site: source.site,
      taken: source.taken,
    },
    method: { north: source.north, albedo: 'the photograph’s own sky and Sun irradiance' },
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
await writeLandscape(OUT, id, band, meta, QUALITY[id] ?? USUAL_QUALITY, debug);
