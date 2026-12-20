// The sources the built textures come from, fetched into .cache/sources and checked against their digests, so that
// tools/build-milkyway.mts and tools/build-landscape.mts can rebuild public/data byte for byte, and
// tools/build-planets.mts src/physics/planetData.ts.
//
//   pnpm data:sources [name ...]      (all by default)
//
// Then:
//   pnpm data:milkyway --gaia .cache/sources/Gaia_EDR3_flux_cartesian_4k.png
//   pnpm data:landscape rogland --from .cache/sources/rogland_clear_night_8k.hdr
//   pnpm data:landscape grandbarachois --from .cache/sources/Grand-Barachois
// The builders check the same digests (the landscape package file by file) before they use a file.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../.cache/sources/', import.meta.url));

const SOURCES: Record<string, { url: string; sha256: string; unzip?: true }> = {
  // ESA/Gaia/DPAC, CC BY-SA 3.0 IGO; the 4000 × 2000 PNG behind "Download" on https://sci.esa.int/s/AGvg9O8.
  'Gaia_EDR3_flux_cartesian_4k.png': {
    url: 'https://sci.esa.int/documents/33580/35361/Gaia_EDR3_flux_cartesian_4k.png/4648ec09-6c63-47a5-d0da-3ab3e0b42afe',
    sha256: '68fef2ee355015f84a43105bbf296f5a8d8b38d2fe8fe1a068ba1402e9ce5550',
  },
  // Greg Zaal (Poly Haven), CC0, https://polyhaven.com/a/rogland_clear_night.
  'rogland_clear_night_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/rogland_clear_night_8k.hdr',
    sha256: '95149afb3246c34e4b25cb987dea090d28e91f5e3d7fe72b5d290ea76bab0589',
  },
  // Grzegorz Wronkowski (Poly Haven), CC0, https://polyhaven.com/a/ludwikowice_farmland.
  'ludwikowice_farmland_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/ludwikowice_farmland_8k.hdr',
    sha256: '65607458b52aa618585bef4e8a633296c1f65338992beb65def26c3608b34313',
  },
  // Grzegorz Wronkowski (Poly Haven), CC0, https://polyhaven.com/a/autumn_hill_view.
  'autumn_hill_view_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/autumn_hill_view_8k.hdr',
    sha256: '5c688a1ea64fc444d2ebf9221418e4fadceb46e68cb156d45e9de4ca752c7cff',
  },
  // Andreas Mischok (Poly Haven), CC0, https://polyhaven.com/a/spaichingen_hill.
  'spaichingen_hill_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/spaichingen_hill_8k.hdr',
    sha256: 'af88262d7cd5951b8c808314d754a6d0e411229ab7e76a5feb8bf05e3579551b',
  },
  // Dimitrios Savva, Jarod Guest (Poly Haven), CC0, https://polyhaven.com/a/rolling_hills.
  'rolling_hills_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/rolling_hills_8k.hdr',
    sha256: '99697774a5d842190c64b4280b918ecf2a40ad1501b3b8691e5d7d827229db46',
  },
  // Savva Zakharov (Poly Haven), CC0, https://polyhaven.com/a/ticknock_04.
  'ticknock_04_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/ticknock_04_8k.hdr',
    sha256: '9e1550c186ebe622d7ca8753417c54d060723d6b9e1271a0f283d83b9ab0cbc3',
  },
  // Grzegorz Wronkowski (Poly Haven), CC0, https://polyhaven.com/a/pisztyk.
  'pisztyk_8k.hdr': {
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/pisztyk_8k.hdr',
    sha256: 'f1c3482edb649249725f4285c2a650b46d53023ba02583eed96a5cb8082122bc',
  },
  // Grzegorz Wronkowski (Open HDRI), CC0, https://openhdri.org/h/pilgrim-farmland-october-sun; 1.3 GB.
  'pilgrim-farmland-october-sun_16K.exr': {
    url: 'https://dl.openhdri.org/file/openexr/pilgrim-farmland-october-sun_16K.exr',
    sha256: '6054a7306ab4f34b3b6abf5abc53e3f9c5c3976dd29164830902cd6d58c7a0bd',
  },
  // Pierre Bédard, public domain; the stellarium-data "landscapes" release.
  'Grand-Barachois.zip': {
    url: 'https://github.com/Stellarium/stellarium-data/releases/download/landscapes/Grand-Barachois.zip',
    sha256: 'd26ca8faba9ab97343c83501a6ce8fff6c476ad051978d83df76476363be24e7',
    unzip: true,
  },
  // Karkoschka (1998), NASA PDS Atmospheres Node, ESO-J/S/N/U-SPECTROPHOTOMETER-4-V2.0, volume GBAT_0001.
  'karkoschka-1995low.tab': {
    url: 'https://atmos.nmsu.edu/pdsd/archive/data/eso-jsnu-spectrophotometer-4-v20/gbat_0001/data/1995low.tab',
    sha256: 'd8071e071c2c0a60052ec6c164e151bd42847acf5d9bfbe1e9b2f76bf49a788b',
  },
};

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SOURCES);
mkdirSync(DIR, { recursive: true });
for (const name of names) {
  const source = SOURCES[name];
  if (!source) throw new Error(`Unknown source ${name}; known: ${Object.keys(SOURCES).join(', ')}`);
  const path = DIR + name;
  if (!existsSync(path) || digest(readFileSync(path)) !== source.sha256) {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`${source.url}: ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const got = digest(bytes);
    if (got !== source.sha256) throw new Error(`${name}: digest ${got}, expected ${source.sha256}`);
    writeFileSync(path, bytes);
  }
  if (source.unzip) {
    // bsdtar (Windows, macOS) reads zip; elsewhere unzip.
    try {
      execFileSync('unzip', ['-o', '-q', path, '-d', DIR]);
    } catch {
      execFileSync('tar', ['-xf', path, '-C', DIR]);
    }
  }
  console.log(`${name}: ok`);
}
