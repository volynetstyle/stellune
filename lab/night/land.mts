// The skyline of a landscape: how high the land stands, in degrees, over the whole turn and in the half that the night scene looks at.
import { readFileSync } from 'node:fs';
for (const dir of process.argv.slice(2))
  for (const id of ['rogland', 'grandbarachois']) {
    const j = JSON.parse(readFileSync(`${dir}/public/data/landscapes/${id}.json`, 'utf8'));
    const key = Object.keys(j).find((k) => /horizon|skyline/i.test(k)),
      h: number[] = key ? j[key] : [];
    if (!h.length) { console.log(dir, id, Object.keys(j)); continue; }
    const unit = Math.max(...h.map(Math.abs)) < 2 ? 180 / Math.PI : 1,
      south = h.slice(Math.floor(h.length / 4), Math.floor((3 * h.length) / 4)),
      mean = (v: number[]) => ((unit * v.reduce((s, x) => s + x, 0)) / v.length).toFixed(2);
    console.log(dir, id, key, `mean ${mean(h)}°, south half ${mean(south)}°, highest ${(unit * Math.max(...h)).toFixed(1)}°`);
  }
