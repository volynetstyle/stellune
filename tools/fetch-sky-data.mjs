import { writeProjectFile } from './lib/project.ts';
import { fetchChecked } from './lib/http.ts';
const url =
  'https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/master/western/index.json';
const response = await fetchChecked(url, { label: 'Constellations', timeoutMs: 15000 });
const data = await response.json();
await writeProjectFile(
  'src/data/constellations.json',
  JSON.stringify(
    data.constellations.map((item) => ({
      name: item.common_name.native,
      lines: item.lines,
    })),
  ),
);
const description = await fetch(
  'https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/master/western/description.md',
);
console.log((await description.text()).split('## License')[1]);
const original = 'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg';
// A byte-for-byte NASA SVS texture mirrored by COSMOS, if the NASA host is offline.
const mirror =
  'https://raw.githubusercontent.com/sudoaanish/COSMOS/master/assets/textures/moon-lroc-2k.jpg';
let moon;
try {
  moon = await fetch(original, { signal: AbortSignal.timeout(12000) });
} catch {
  moon = await fetch(mirror, { signal: AbortSignal.timeout(15000) });
}
if (!moon.ok) throw new Error(`Moon texture: ${moon.status}`);
await writeProjectFile('public/textures/moon.jpg', Buffer.from(await moon.arrayBuffer()));
console.log(`Saved ${data.constellations.length} constellations and NASA Moon texture`);
