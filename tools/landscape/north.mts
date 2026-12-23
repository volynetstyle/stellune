// Where north is in a photograph by day: its skyline against one computed from terrain heights. A measurement for
// tools/build-landscape.mts (`azimuth`), run by hand; nothing from the heights is shipped.
//
//   node --experimental-strip-types tools/landscape/north.mts <id> [<from> <to>]
//
// Reads the built public/data/landscapes/<id>.json, which has to be built with --as-photographed, and prints by how much `azimuth` should grow. <from> <to>: use
// only these azimuths (as built), where trees near the camera hide the rest.
//
// Heights: AWS Terrain Tiles (https://registry.opendata.aws/terrain-tiles), 12 m to 200 m per pixel by distance. The
// stated place may be hundreds of metres off, so the camera moves over a grid around it. A fit counts by its error
// against the relief of the terrain skyline: a level sea fits anywhere and tells nothing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../..', import.meta.url)),
  CACHE = `${root}.cache/terrain/`;
const DEG = Math.PI / 180,
  EARTH = 6371000,
  BINS = 720,
  REFRACTION = 0.13,
  SPAN = 1500,
  STEP = 250;

const [id, from = '0', to = '360'] = process.argv.slice(2);
if (!id) throw new Error('north.mts <id> [<from> <to>]');
const built = JSON.parse(readFileSync(`${root}public/data/landscapes/${id}.json`, 'utf8')) as {
  horizon: number[];
  source: { site: { latitude: number; longitude: number } };
};
const { latitude, longitude } = built.source.site;

/** The lower of the horizon's bins within each half degree: between the trees rather than over them. */
const photo = Array.from({ length: BINS }, (_, b) => {
  const n = built.horizon.length;
  return Math.min(...built.horizon.slice(Math.floor((b * n) / BINS), Math.floor(((b + 1) * n) / BINS)));
});
const used = [...photo.keys()].filter((b) => b / 2 >= +from && b / 2 < +to);

const tiles = new Map<string, Promise<Float32Array>>();
const tile = (z: number, x: number, y: number) => {
  const key = `${z}-${x}-${y}`;
  let heights = tiles.get(key);
  if (!heights)
    tiles.set(
      key,
      (heights = (async () => {
        const path = `${CACHE}${key}.png`;
        for (let attempt = 1; !existsSync(path); attempt++)
          try {
            const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`);
            if (!r.ok) throw new Error(`${key}: ${r.status}`);
            writeFileSync(path, new Uint8Array(await r.arrayBuffer()));
          } catch (error) {
            if (attempt === 4) throw error;
          }
        const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        return Float32Array.from({ length: 65536 }, (_, i) => {
          const at = i * info.channels;
          return data[at]! * 256 + data[at + 1]! + data[at + 2]! / 256 - 32768;
        });
      })()),
    );
  return heights;
};
const loaded = new Map<string, Float32Array>();
const zoomAt = (distance: number) => (distance < 4000 ? 13 : distance < 16000 ? 11 : 9);
const pixel = (z: number, lat: number, lon: number): [number, number] => {
  const n = 2 ** z * 256;
  return [((lon + 180) / 360) * n - 0.5, ((1 - Math.asinh(Math.tan(lat * DEG)) / Math.PI) / 2) * n - 0.5];
};
const height = (z: number, lat: number, lon: number) => {
  const [x, y] = pixel(z, lat, lon),
    x0 = Math.floor(x),
    y0 = Math.floor(y);
  const at = (i: number, j: number) => {
    const t = loaded.get(`${z}-${i >> 8}-${j >> 8}`);
    if (!t) throw new Error(`No heights at ${lat}, ${lon}`);
    return t[(j & 255) * 256 + (i & 255)]!;
  };
  const [fx, fy] = [x - x0, y - y0];
  return (
    (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) +
    (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
  );
};
const distances: number[] = [];
for (let d = 60; d < 90000; d *= 1.012) distances.push(d);
const along = (lat: number, lon: number, d: number, azimuth: number): [number, number] => {
  const s = d / EARTH,
    f = lat * DEG;
  const p = Math.asin(Math.sin(f) * Math.cos(s) + Math.cos(f) * Math.sin(s) * Math.cos(azimuth));
  return [
    p / DEG,
    lon + Math.atan2(Math.sin(azimuth) * Math.sin(s) * Math.cos(f), Math.cos(s) - Math.sin(f) * Math.sin(p)) / DEG,
  ];
};
const moved = (north: number, east: number): [number, number] => [
  latitude + north / 111200,
  longitude + east / 111200 / Math.cos(latitude * DEG),
];

/** Every tile that a ray from any camera of the grid can read. */
async function load() {
  mkdirSync(CACHE, { recursive: true });
  const need = new Set<string>();
  for (const z of [13, 11, 9]) {
    const reach = distances.filter((d) => zoomAt(d) === z).at(-1)! + SPAN * 1.5 + 500;
    const [x0, y0] = pixel(z, ...moved(reach, -reach * 1.02)),
      [x1, y1] = pixel(z, ...moved(-reach, reach * 1.02));
    for (let x = Math.floor(x0) >> 8; x <= (Math.ceil(x1) + 1) >> 8; x++)
      for (let y = Math.floor(y0) >> 8; y <= (Math.ceil(y1) + 1) >> 8; y++) need.add(`${z}-${x}-${y}`);
  }
  const keys = [...need];
  for (let i = 0; i < keys.length; i += 16)
    await Promise.all(
      keys.slice(i, i + 16).map(async (key) => {
        const [z, x, y] = key.split('-').map(Number) as [number, number, number];
        loaded.set(key, await tile(z, x, y));
      }),
    );
}

function skyline(north: number, east: number) {
  const here = moved(north, east),
    eye = height(13, ...here) + 1.7;
  return Array.from({ length: BINS }, (_, b) => {
    let top = -90;
    for (const d of distances) {
      const h = Math.max(0, height(zoomAt(d), ...along(...here, d, ((b + 0.5) / BINS) * 2 * Math.PI)));
      top = Math.max(top, Math.atan2(h - eye - (d * d * (1 - REFRACTION)) / 2 / EARTH, d) / DEG);
    }
    return top;
  });
}

interface Fit {
  /** Half degrees that the photograph has to be turned by, toward east. */
  turn: number;
  north: number;
  east: number;
  error: number;
  score: number;
  level: number;
}
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
/** The mean of the best 70 %: trees and houses, which the heights do not have, are the rest. */
const spread = (v: number[], centre: number) => {
  const a = v.map((x) => Math.abs(x - centre)).sort((p, q) => p - q),
    keep = Math.floor(a.length * 0.7);
  return a.slice(0, keep).reduce((s, x) => s + x, 0) / keep;
};
function fits(terrain: number[], north: number, east: number): Fit[] {
  return Array.from({ length: BINS }, (_, turn) => {
    const under = used.map((b) => terrain[(b + turn) % BINS]!),
      apart = used.map((b, i) => photo[b]! - under[i]!);
    const level = middle(apart),
      error = spread(apart, level);
    return { turn, north, east, error, level, score: error / (0.05 + spread(under, middle(under))) };
  });
}
const signed = (turn: number) => (turn > BINS / 2 ? turn - BINS : turn) / 2;
const show = (f: Fit) =>
  `${signed(f.turn).toFixed(1)}°, error ${f.error.toFixed(3)}° (${f.score.toFixed(2)} of the relief), ` +
  `camera ${f.north} m north and ${f.east} m east of the stated place, level ${f.level.toFixed(2)}°`;

await load();
const all: Fit[] = [];
for (let north = -SPAN; north <= SPAN; north += STEP)
  for (let east = -SPAN; east <= SPAN; east += STEP) all.push(...fits(skyline(north, east), north, east));
const stated = all.filter((f) => !f.north && !f.east).sort((a, b) => a.score - b.score);
all.sort((a, b) => a.score - b.score);
console.log(`${id}, azimuths ${from}–${to}. Turn the photograph by:`);
console.log(`  from the stated place   ${show(stated[0]!)}`);
const apart: Fit[] = [];
for (const f of all) {
  if (apart.every((g) => Math.abs(signed((f.turn - g.turn + BINS) % BINS)) > 5)) apart.push(f);
  if (apart.length === 4) break;
}
apart.forEach((f, i) => console.log(`  ${i ? 'or    ' : 'best  '}                  ${show(f)}`));
const unturned = all.find((f) => Math.abs(signed(f.turn)) <= 2)!;
console.log(`  as built, within 2°     ${show(unturned)}`);
