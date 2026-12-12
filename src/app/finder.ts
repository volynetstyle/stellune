import { horizontal } from '../astro/earth.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { DEG, mul, transpose, type Vec3 } from '../astro/vec.ts';
import type { StarName } from '../render/assets.ts';
import type { View } from '../render/projection.ts';
import { PLANETS } from '../astro/bodies.ts';

export function namedDirection(sky: Sky, records: Float32Array, index: number) {
  const i = index * 9;
  return starDirection(
    sky,
    [records[i]!, records[i + 1]!, records[i + 2]!],
    [records[i + 3]!, records[i + 4]!, records[i + 5]!],
    records[i + 6]!,
  );
}

import { key, constellation, type Target } from '../astro/atlas.ts';
import { PAGE, STRIDE, decode, MAS } from '../astro/gaia.ts';
import { centrePixelAngle, unproject, project } from '../render/projection.ts';
import type { Options, Renderer } from '../render/renderer.ts';
import { catalogue, type Overlays } from './overlays.ts';

function gaia(data: DataView, i: number) {
  const id = data.getBigUint64(i * STRIDE + 24, true);
  if (!id) return '';
  const { g, colour, velocity } = decode(data, i);
  return [
    'Gaia DR4 ' + id,
    'G ' + g.toFixed(2),
    Number.isFinite(colour) ? 'BP−RP ' + colour.toFixed(2) : '',
    Number.isFinite(velocity) ? velocity.toFixed(1) + ' km/s' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function stellar(records: Float32Array, index: number, n?: StarName, data?: DataView): Target {
  const o = index * 9,
    plx = records[o + 6]! / MAS,
    magnitude = records[o + 7]!;
  const pc = 1000 / plx;
  const motion = Math.hypot(records[o + 3]!, records[o + 4]!, records[o + 5]!) / MAS;
  const details = [
    plx > 0
      ? '≈ ' + (pc * 3.26156).toPrecision(4) + ' ly · Mᵥ ' + (magnitude - 5 * Math.log10(pc / 10)).toFixed(2)
      : '',
    motion.toFixed(1) + ' mas/yr',
    Math.round(records[o + 8]!) + ' K',
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    name:
      n?.name ||
      n?.designation ||
      (data ? 'Gaia DR4 ' + data.getBigUint64(index * STRIDE + 24, true) : 'Star ' + (index + 1)),
    aliases: n?.aliases,
    type: 'Star',
    position: [records[o]!, records[o + 1]!, records[o + 2]!],
    magnitude,
    details,
    star: data ? undefined : index,
    source: data ? gaia(data, index) : undefined,
    direction: (sky) => namedDirection(sky, records, index),
  };
}

type Planets = [string, number | null][][];
export function skyFinder(
  names: StarName[],
  records: Float32Array,
  overlays: Overlays,
  renderer: Renderer,
  state: { view: View; options: Options },
) {
  const targets: Target[] = [
    { name: 'Moon', type: 'Satellite', direction: (s) => s.moon.direction },
    { name: 'Sun', type: 'Star', direction: (s) => s.sun.direction },
  ];
  PLANETS.forEach(({ name }, i) =>
    targets.push({
      name: name[0]!.toUpperCase() + name.slice(1),
      type: 'Planet',
      direction: (s) => s.planets[i]!.direction,
    }),
  );
  const byIndex = new Map(names.map((n) => [n.index, n]));
  const stars = names.map((n) => ({
    name: n.name || n.designation,
    type: 'Star',
    star: n.index,
    aliases: n.aliases,
    direction: (sky: Sky) => namedDirection(sky, records, n.index),
  }));
  targets.push(...stars);
  const { atlas } = overlays;
  const dialog = document.querySelector('dialog')!;
  const input = dialog.querySelector('input')!;
  const results = dialog.querySelector('.results')!;
  const list = document.createElement('div');
  results.prepend(list);
  const info = document.getElementById('target')!;
  const readout = info.querySelector('small')!;
  const search = document.getElementById('search')!;
  search.ariaLabel = search.title = dialog.ariaLabel = 'Find in sky or atlas';
  input.placeholder = 'Star, planet, M31, NGC, constellation…';
  const details = document.createElement('p');
  readout.before(details);
  let tracked: Target | undefined, lastSky: Sky | undefined;
  let planets: Promise<Planets> | undefined;
  const clear = () => {
    if (!tracked) return;
    info.hidden = true;
    tracked = undefined;
    overlays.select();
  };
  info.querySelector('button')!.onclick = clear;
  function select(t: Target) {
    const target = t.star != null ? stellar(records, t.star, byIndex.get(t.star)) : t;
    if (dialog.open) dialog.close();
    tracked = target;
    overlays.select(target);
    info.hidden = false;
    info.querySelector('h2')!.textContent = target.name;
    document.querySelector('details')!.open = false;
    if (!document.getElementById('settings')!.hidden) document.getElementById('collapse')!.click();
    let extra = target.source?.replace(target.name + ' · ', '') ?? '',
      region = '';
    const update = () => {
      if (tracked !== target) return;
      details.textContent = [
        [
          target.type,
          region,
          ...(target.aliases ?? []).filter((x) => x !== target.name),
          target.magnitude != null ? 'mag ' + target.magnitude.toFixed(2) : '',
        ]
          .filter(Boolean)
          .join(' · '),
        target.details,
        extra,
        target.related?.length ? 'Related · ' + target.related.join(', ') : '',
      ]
        .filter(Boolean)
        .join('\n');
    };
    update();
    if (target.position && target.layer !== 'figures')
      void overlays.load('figures').then(() => {
        region = constellation(atlas.figures, target.position!) ?? '';
        update();
      });
    if (target.host != null) {
      planets ??= catalogue<Planets>('planets');
      void planets
        .then((rows) => {
          extra = rows[target.host!]!.map(
            ([name, period]) => name + (period ? ' · ' + Number(period.toPrecision(5)) + ' d' : ''),
          ).join('\n');
          update();
        })
        .catch(() => {
          planets = undefined;
        });
    }
    if (target.star != null) {
      const i = target.star;
      void fetch(import.meta.env.BASE_URL + 'data/gaia/core' + Math.floor(i / PAGE) + '.bin')
        .then((r) => r.arrayBuffer())
        .then((bytes) => {
          extra = gaia(new DataView(bytes), i % PAGE);
          update();
        })
        .catch(() => {});
    }
  }

  // Pick from exactly the groups dispatched to the GPU. This runs only on a
  // tap, after drag and multi-touch recognition, with cached CSS dimensions.
  const canvas = renderer.surface.canvas;
  let down: PointerEvent | undefined;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    down = e.isPrimary ? e : undefined;
    clear();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 6) down = undefined;
  });
  canvas.addEventListener('pointercancel', () => {
    down = undefined;
  });
  canvas.addEventListener('pointerup', (e) => {
    const sky = lastSky;
    if (!down || down.pointerId !== e.pointerId || !sky) return;
    down = undefined;
    const { cssWidth: w, cssHeight: h } = renderer.surface;
    let best = e.pointerType === 'touch' ? 18 : 10,
      hit: Target | undefined;
    for (const { x, y, target } of overlays.hits) {
      const distance = Math.hypot(x - e.clientX, y - e.clientY);
      if (distance < best) {
        best = distance;
        hit = target;
      }
    }
    if (hit) {
      select(hit);
      return;
    }
    const test = (dir: Vec3, penalty: number) => {
      const apparent = renderer.apparent(dir, state.options.refraction);
      if (apparent[2] < Math.sin(renderer.refractionTable?.horizonApparent ?? 0)) return false;
      const p = project(apparent, state.view, w, h);
      if (!p) return false;
      const distance = Math.hypot(p[0] - e.clientX, p[1] - e.clientY) + penalty;
      if (distance >= best || (state.options.terrain && renderer.terrainHides(apparent))) return false;
      best = distance;
      return true;
    };
    for (const body of targets.slice(0, targets.length - stars.length)) if (test(body.direction(sky), 0)) hit = body;
    const limit = state.options.eye ? state.options.darkSkyLimit + 0.5 : Infinity;
    const ray = mul(transpose(sky.gcrsToEnu), unproject(e.clientX, e.clientY, state.view, w, h));
    const near = Math.cos(Math.min(Math.PI, best * centrePixelAngle(state.view.fov, h) + 0.055));
    const consider = (r: Float32Array, i: number, data?: DataView) => {
      const o = i * 9;
      if (r[o]! * ray[0] + r[o + 1]! * ray[1] + r[o + 2]! * ray[2] < near) return;
      const m = r[o + 7]!;
      if (m > limit || Math.max(0, m) * 0.48 >= best) return;
      if (test(namedDirection(sky, r, i), Math.max(0, m) * 0.48))
        hit = stellar(r, i, data ? undefined : byIndex.get(i), data);
    };
    const { cells } = renderer;
    for (let g = 0; g < cells.count; g++) {
      const group = cells.groups[g]!;
      for (let j = 0; j < group >>> 24; j++) consider(records, cells.indices[(group & 0xffffff) + j]!);
    }
    renderer.gaia.visit(consider);
    if (hit) select(hit);
  });

  // Scroll before either the atlas or the sky changes the results. Scrolling
  // after replacing rows forces a synchronous layout on every keystroke.
  input.addEventListener('beforeinput', () => {
    results.scrollTop = 0;
  });
  const rows = Array.from({ length: 6 }, () => {
    const item = document.createElement('button');
    item.hidden = true;
    const name = document.createTextNode('');
    const label = document.createElement('small');
    item.append(name, label);
    list.append(item);
    let target: Target | undefined;
    item.onclick = () => {
      if (target) select(target);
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
  const index = targets.map((t) => ({ t, keys: [t.name, ...(t.aliases ?? [])].map(key) }));
  let indexed = 0;
  function filter() {
    while (indexed < atlas.objects.length) {
      const t = atlas.objects[indexed++]!;
      index.push({ t, keys: [t.name, ...(t.aliases ?? [])].map(key) });
    }
    const q = key(input.value);
    const exact: Target[] = [],
      prefix: Target[] = [],
      partial: Target[] = [];
    for (const { t, keys } of index) {
      if (keys.includes(q)) exact.push(t);
      else if (prefix.length < 6 && keys.some((k) => k.startsWith(q))) prefix.push(t);
      else if (partial.length < 6 && keys.some((k) => k.includes(q))) partial.push(t);
      if (!q && prefix.length === 6) break;
    }
    const matches = [...exact, ...prefix, ...partial];
    rows.forEach((row, i) => row(matches[i]));
    if (matches.length) results.querySelector('p')!.hidden = true;
  }
  let pending: Promise<void> | undefined;
  input.addEventListener('focus', () => {
    pending = Promise.all([overlays.load('deep'), overlays.load('hosts'), overlays.load('figures')]).then(() => {
      pending = undefined;
      filter();
    });
  });
  input.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' || !pending) return;
      const query = key(input.value);
      if (!index.some((item) => item.keys.includes(query))) {
        e.stopImmediatePropagation();
        e.preventDefault();
        const q = input.value;
        void pending.then(() => {
          if (dialog.open && input.value === q)
            results.querySelector<HTMLElement>(':is(button,a):not([hidden])')?.click();
        });
      }
    },
    true,
  );
  input.addEventListener('input', filter);
  filter();
  return (sky: Sky, view: View, apparent: (dir: Vec3) => Vec3) => {
    if (sky === lastSky && !tracked) return;
    lastSky = sky;
    if (!tracked) return;
    const { azimuth, elevation } = horizontal(apparent(tracked.direction(sky)));
    view.azimuth = azimuth;
    view.elevation = elevation;
    const text = `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`;
    if (text !== readout.textContent) readout.textContent = text;
  };
}
