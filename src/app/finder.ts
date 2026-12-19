import { horizontal } from '../astro/earth.ts';
import {
  bodyIds, bodyOf, direction, enrich, ensure, loadNumbers, NONE, objectName, objectType, observedBody, provenance, region,
  relations, resolve, search, type Catalog, type ObjectId,
} from '../astro/catalog.ts';
import { canonical, gaiaSourceId } from '../astro/designations.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { angle, DEG, mul, transpose, type Vec3 } from '../astro/vec.ts';
import { centrePixelAngle, unproject, project, type View } from '../render/projection.ts';
import type { Options, Place } from '../render/state.ts';
import type { RenderState } from '../render/frame.ts';
import { Card } from './card.ts';
import { describe } from './describe.ts';
import type { Overlays } from './overlays.ts';

const ROWS = 6;

/** Search, picking and tracking: every way of choosing an object ends in its id. */
export function skyFinder(
  catalog: Catalog,
  overlays: Overlays,
  renderer: RenderState,
  state: { view: View; options: Options; place: Place },
) {
  const dialog = document.querySelector('dialog')!;
  const input = dialog.querySelector('input')!;
  const results = dialog.querySelector('.results')!;
  const list = document.createElement('div');
  results.prepend(list);
  const info = document.getElementById('target')!;
  const readout = info.querySelector('small')!;
  const searchButton = document.getElementById('search')!;
  searchButton.ariaLabel = searchButton.title = dialog.ariaLabel = 'Find in sky or atlas';
  input.placeholder = 'Star, planet, M31, HD 209458, Gaia DR4…';
  const details = document.createElement('p');
  const links = document.createElement('nav');
  links.className = 'relations';
  links.ariaLabel = 'Related objects';
  readout.before(details, links);
  const card = new Card(catalog, info);
  let tracked: ObjectId | undefined, lastSky: Sky | undefined, shown = '';
  /** The tracked object's constellation, once the boundaries are loaded. */
  let place: { id: ObjectId; revision: number; region?: string } | undefined;

  const clear = () => {
    if (tracked === undefined) return;
    info.hidden = true;
    tracked = undefined;
    overlays.select();
  };
  info.querySelector('button')!.onclick = clear;

  const describeTracked = () => {
    if (tracked === undefined) return;
    const title = info.querySelector('h2')!;
    const name = objectName(catalog, tracked);
    if (title.textContent !== name) title.textContent = name;
    if (place?.id !== tracked || place.revision !== catalog.revision)
      place = { id: tracked, revision: catalog.revision, region: region(catalog, tracked) };
    const source = provenance(catalog, tracked);
    const text = [...describe(catalog, tracked, lastSky, place.region), source ? 'Source · ' + source : ''].filter(Boolean).join('\n');
    if (text !== shown) details.textContent = shown = text;
  };
  function select(target: ObjectId) {
    if (dialog.open) dialog.close();
    tracked = target;
    overlays.select(target);
    info.hidden = false;
    shown = '';
    describeTracked();
    card.show(target);
    links.replaceChildren(
      ...relations(catalog, target).map((r) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = r.name;
        button.title = (r.kind === 'component' ? 'Component of ' : 'Related · ') + (r.detail ?? r.name);
        button.onclick = () => {
          if (r.target === NONE) return;
          void ensure(catalog, r.target).then(() => {
            if (tracked === target) select(r.target);
          });
        };
        return button;
      }),
    );
    links.hidden = !links.childElementCount;
    document.querySelector('details')!.open = false;
    if (!document.getElementById('settings')!.hidden) document.getElementById('collapse')!.click();
    void enrich(catalog, target).then(() => {
      if (tracked === target) describeTracked();
    });
  }
  /** Selects an object once what it needs is fetched. */
  const open = (target: ObjectId) => ensure(catalog, target).then(() => target);

  /** The body whose disc is under a pixel, the nearest if one covers another; nothing behind the ground. */
  const discAt = (sky: Sky, x: number, y: number) => {
    const { cssWidth, cssHeight } = renderer.surface;
    const ray = unproject(x, y, state.view, cssWidth, cssHeight);
    if (ray[2] < renderer.frame.horizonSin || (state.options.terrain && renderer.terrainHides(ray))) return undefined;
    let hit: ObjectId | undefined, nearest = Infinity;
    for (const id of bodyIds(catalog)) {
      const body = observedBody(catalog, sky, id)!;
      const radius = bodyOf(catalog, id) === 'moon' ? renderer.frame.moonRadius : body.angularRadius;
      if (body.distanceKm < nearest && angle(ray, renderer.apparent(body.direction, state.options.refraction)) <= radius) {
        nearest = body.distanceKm;
        hit = id;
      }
    }
    return hit;
  };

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
    const disc = discAt(sky, e.clientX, e.clientY);
    if (disc !== undefined) return select(disc);
    const { cssWidth: w, cssHeight: h } = renderer.surface;
    let best = e.pointerType === 'touch' ? 18 : 10;
    let hit: ObjectId | undefined;
    for (const { x, y, target } of overlays.hits) {
      const distance = Math.hypot(x - e.clientX, y - e.clientY);
      if (distance < best) {
        best = distance;
        hit = target;
      }
    }
    if (hit !== undefined) return select(hit);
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
    for (const body of bodyIds(catalog)) if (test(direction(catalog, sky, body)!, 0)) hit = body;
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
      if (test(at, Math.max(0, m) * 0.48)) hit = id;
    });
    if (hit !== undefined) select(hit);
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
    let target: ObjectId | undefined;
    item.onclick = () => {
      const chosen = target;
      if (chosen === undefined) return;
      void open(chosen).then((id) => {
        if (target === chosen) select(id);
      });
    };
    return (match?: ObjectId) => {
      if (target === match) return;
      target = match;
      item.hidden = match === undefined;
      if (match !== undefined) {
        name.data = objectName(catalog, match);
        label.textContent = 'Track · ' + objectType(catalog, match);
      }
    };
  });
  const show = (matches: ObjectId[]) => {
    rows.forEach((row, i) => row(matches[i]));
    if (matches.length) results.querySelector('p')!.hidden = true;
  };
  let searched = '';
  function filter() {
    const text = input.value;
    searched = text;
    show(search(catalog, text, ROWS));
    // A Gaia source is found by fetching the survey tiles around its HEALPix pixel.
    if (gaiaSourceId(canonical(text)) !== undefined)
      void resolve(catalog, text).then((id) => {
        if (id !== undefined && searched === text)
          show([id, ...search(catalog, text, ROWS - 1).filter((x) => x !== id)]);
      });
  }
  // The HIP, HD and HR numbers are searched once they arrive.
  input.addEventListener('focus', () => {
    void loadNumbers(catalog).then(filter, filter);
  });
  // Enter selects the object with that designation in any catalogue, loading what is needed, before the first row.
  input.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const text = input.value;
      void resolve(catalog, text).then((id) => {
        if (!dialog.open || input.value !== text) return;
        if (id !== undefined) select(id);
        else results.querySelector<HTMLElement>(':is(button,a):not([hidden])')?.click();
      });
    },
    true,
  );
  input.addEventListener('input', filter);
  searchButton.addEventListener('click', filter);

  return (sky: Sky, view: View, apparent: (dir: Vec3) => Vec3) => {
    if (sky === lastSky && tracked === undefined) return;
    lastSky = sky;
    if (tracked === undefined) return;
    describeTracked();
    const at = direction(catalog, sky, tracked);
    if (!at) return;
    const { azimuth, elevation } = horizontal(apparent(at));
    view.azimuth = azimuth;
    view.elevation = elevation;
    const text = `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`;
    if (text !== readout.textContent) readout.textContent = text;
    card.update(sky, state.place, elevation, Math.sin(elevation) >= renderer.frame.horizonSin);
  };
}
