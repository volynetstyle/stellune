import { horizontal } from '../astro/earth.ts';
import { canonical, gaiaSourceId } from '../astro/designations.ts';
import { describe, direction, type SkyObject } from '../astro/objects.ts';
import type { Hit, Registry } from '../astro/registry.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { DEG, mul, transpose, type Vec3 } from '../astro/vec.ts';
import { centrePixelAngle, unproject, project, type View } from '../render/projection.ts';
import type { Options, Renderer } from '../render/renderer.ts';
import type { Overlays } from './overlays.ts';

const ROWS = 6;

/** Search, picking and tracking: every way of choosing an object ends in the registry's one instance of it. */
export function skyFinder(
  registry: Registry,
  overlays: Overlays,
  renderer: Renderer,
  state: { view: View; options: Options },
) {
  const dialog = document.querySelector('dialog')!;
  const input = dialog.querySelector('input')!;
  const results = dialog.querySelector('.results')!;
  const list = document.createElement('div');
  results.prepend(list);
  const info = document.getElementById('target')!;
  const readout = info.querySelector('small')!;
  const search = document.getElementById('search')!;
  search.ariaLabel = search.title = dialog.ariaLabel = 'Find in sky or atlas';
  input.placeholder = 'Star, planet, M31, HD 209458, Gaia DR4…';
  const details = document.createElement('p');
  const relations = document.createElement('nav');
  relations.className = 'relations';
  relations.ariaLabel = 'Related objects';
  readout.before(details, relations);
  let tracked: SkyObject | undefined, lastSky: Sky | undefined, shown = '';

  const clear = () => {
    if (!tracked) return;
    info.hidden = true;
    tracked = undefined;
    overlays.select();
  };
  info.querySelector('button')!.onclick = clear;

  const describeTracked = () => {
    if (!tracked) return;
    const title = info.querySelector('h2')!;
    if (title.textContent !== tracked.name) title.textContent = tracked.name;
    const source = registry.provenance(tracked);
    const text = [...describe(tracked, lastSky, registry.region(tracked)), source ? 'Source · ' + source : ''].filter(Boolean).join('\n');
    if (text !== shown) details.textContent = shown = text;
  };
  function select(target: SkyObject) {
    if (dialog.open) dialog.close();
    tracked = target;
    overlays.select(target);
    info.hidden = false;
    shown = '';
    describeTracked();
    relations.replaceChildren(
      ...target.relations
        .filter((r) => r.target)
        .map((r) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = r.name;
          button.title = (r.kind === 'component' ? 'Component of ' : 'Related · ') + (r.detail ?? r.name);
          button.onclick = () => {
            void r.target!().then((next) => {
              if (next && tracked === target) select(next);
            });
          };
          return button;
        }),
    );
    relations.hidden = !relations.childElementCount;
    document.querySelector('details')!.open = false;
    if (!document.getElementById('settings')!.hidden) document.getElementById('collapse')!.click();
    void registry.enrich(target).then(() => {
      if (tracked === target) describeTracked();
    });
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
    let best = e.pointerType === 'touch' ? 18 : 10;
    let hit: (() => SkyObject) | undefined;
    for (const { x, y, target } of overlays.hits) {
      const distance = Math.hypot(x - e.clientX, y - e.clientY);
      if (distance < best) {
        best = distance;
        hit = () => target;
      }
    }
    if (hit) return select(hit());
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
    for (const body of registry.bodies) if (test(direction(sky, body), 0)) hit = () => body;
    const limit = state.options.eye ? state.options.darkSkyLimit + 0.5 : Infinity;
    const ray = mul(transpose(sky.gcrsToEnu), unproject(e.clientX, e.clientY, state.view, w, h));
    const near = Math.cos(Math.min(Math.PI, best * centrePixelAngle(state.view.fov, h) + 0.055));
    // The same records the GPU drew: the stars of the survey tiles in the dispatched groups.
    renderer.stars.visit((r, row, id) => {
      const o = row * 9;
      if (r[o]! * ray[0] + r[o + 1]! * ray[1] + r[o + 2]! * ray[2] < near) return;
      const m = r[o + 7]!;
      if (m > limit || Math.max(0, m) * 0.48 >= best) return;
      const at = starDirection(sky, [r[o]!, r[o + 1]!, r[o + 2]!], [r[o + 3]!, r[o + 4]!, r[o + 5]!], r[o + 6]!);
      if (test(at, Math.max(0, m) * 0.48)) hit = () => registry.star(id)!;
    });
    if (hit) select(hit());
  });

  // Scroll before either the atlas or the sky changes the results. Scrolling
  // after replacing rows forces a synchronous layout on every keystroke.
  input.addEventListener('beforeinput', () => {
    results.scrollTop = 0;
  });
  const rows = Array.from({ length: ROWS }, () => {
    const item = document.createElement('button');
    item.hidden = true;
    const name = document.createTextNode('');
    const label = document.createElement('small');
    item.append(name, label);
    list.append(item);
    let target: Hit | undefined;
    item.onclick = () => {
      const chosen = target;
      void chosen?.open().then((o) => {
        if (target === chosen) select(o);
      });
    };
    return (match?: Hit) => {
      if (target === match) return;
      target = match;
      item.hidden = !match;
      if (match) {
        name.data = match.name;
        label.textContent = 'Track · ' + match.type;
      }
    };
  });
  const show = (matches: Hit[]) => {
    rows.forEach((row, i) => row(matches[i]));
    if (matches.length) results.querySelector('p')!.hidden = true;
  };
  let searched = '';
  function filter() {
    const text = input.value;
    searched = text;
    show(registry.search(text, ROWS));
    // A Gaia source is found by fetching the survey tiles around its HEALPix pixel.
    if (gaiaSourceId(canonical(text)) !== undefined)
      void registry.resolve(text).then((o) => {
        if (o && searched === text)
          show([{ name: o.name, type: o.type, open: async () => o }, ...registry.search(text, ROWS - 1).filter((x) => x.name !== o.name)]);
      });
  }
  input.addEventListener('focus', () => {
    void registry.loadAll().then(filter, filter);
  });
  // Enter selects the object with that designation in any catalogue, loading what is needed, before the first row.
  input.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const text = input.value;
      void registry.resolve(text).then((o) => {
        if (!dialog.open || input.value !== text) return;
        if (o) select(o);
        else results.querySelector<HTMLElement>(':is(button,a):not([hidden])')?.click();
      });
    },
    true,
  );
  input.addEventListener('input', filter);
  // The rows are filled when the dialog opens, in the same task and so before it paints. The search index is built
  // after the first frame (prepareIndex); opening the search earlier builds the rest of it at once.
  search.addEventListener('click', filter);

  return (sky: Sky, view: View, apparent: (dir: Vec3) => Vec3) => {
    if (sky === lastSky && !tracked) return;
    lastSky = sky;
    if (!tracked) return;
    describeTracked();
    const { azimuth, elevation } = horizontal(apparent(direction(sky, tracked)));
    view.azimuth = azimuth;
    view.elevation = elevation;
    const text = `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`;
    if (text !== readout.textContent) readout.textContent = text;
  };
}
