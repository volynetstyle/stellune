import { horizontal } from '../astro/earth.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import type { StarName } from '../render/assets.ts';
import type { View } from '../render/projection.ts';
import { PLANETS } from '../astro/bodies.ts';

export function namedDirection(sky: Sky, records: Float32Array, index: number) {
  const i = index * 9;
  return starDirection(sky, [records[i]!, records[i+1]!, records[i+2]!],
    [records[i+3]!, records[i+4]!, records[i+5]!], records[i+6]!);
}

type Target = { name: string; type: string; direction: (sky: Sky) => Vec3 };

// Reuse the names and proper motions already resident for labels. Only the
// planetarium augments the static atlas search with local tracking results.
export function skyFinder(names: StarName[], records: Float32Array) {
  const targets: Target[] = [
    { name: 'Moon', type: 'Satellite', direction: s => s.moon.direction },
    { name: 'Sun', type: 'Star', direction: s => s.sun.direction },
  ];
  PLANETS.forEach(({ name }, i) => targets.push({
    name: name[0]!.toUpperCase() + name.slice(1), type: 'Planet', direction: s => s.planets[i]!.direction,
  }));
  for (const n of names) if (n.name) targets.push({
    name: n.name, type: 'Star', direction: sky => namedDirection(sky, records, n.index),
  });

  const dialog = document.querySelector('dialog')!;
  const input = dialog.querySelector('input')!;
  const results = dialog.querySelector('.results')!;
  const list = document.createElement('div');
  results.prepend(list);
  const info = document.getElementById('target')!;
  const readout = info.querySelector('small')!;
  const search = document.getElementById('search')!;
  search.ariaLabel = search.title = dialog.ariaLabel = 'Find in sky or atlas';
  input.placeholder = 'Find a star, planet or atlas entry';
  let tracked: Target | undefined;
  const clear = () => {
    info.hidden = true;
    tracked = undefined;
  };
  info.querySelector('button')!.onclick = clear;
  document.getElementById('sky')!.addEventListener('pointerdown', clear);

  // Scroll before either the atlas or the sky changes the results. Scrolling
  // after replacing rows forces a synchronous layout on every keystroke.
  input.addEventListener('beforeinput', () => { results.scrollTop = 0; });
  const rows = Array.from({ length: 6 }, () => {
    const item = document.createElement('button');
    item.hidden = true;
    const name = document.createTextNode('');
    const label = document.createElement('small');
    item.append(name, label);
    list.append(item);
    let target: Target | undefined;
    item.onclick = () => {
      if (!target) return;
      dialog.close();
      tracked = target;
      info.hidden = false;
      info.querySelector('h2')!.textContent = target.name;
      document.querySelector('details')!.open = false;
      if (!document.getElementById('settings')!.hidden) document.getElementById('collapse')!.click();
    };
    return (match?: Target) => {
      if (target === match) return;
      target = match;
      item.hidden = !match;
      if (match) {
        name.data = match.name;
        label.textContent = 'Track · ' + match.type;
      }
    };
  });
  function filter() {
    const q = input.value.toLowerCase().trim();
    let i = 0;
    for (const target of targets) {
      if (!target.name.toLowerCase().includes(q)) continue;
      rows[i++]!(target);
      if (i === rows.length) break;
    }
    if (i) results.querySelector('p')!.hidden = true;
    while (i < rows.length) rows[i++]!();
  }
  input.addEventListener('input', filter);
  filter();

  return (sky: Sky, view: View, apparent: (dir: Vec3) => Vec3) => {
    if (!tracked) return;
    const { azimuth, elevation } = horizontal(apparent(tracked.direction(sky)));
    view.azimuth = azimuth;
    view.elevation = elevation;
    const text = `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`;
    if (text !== readout.textContent) readout.textContent = text;
  };
}
