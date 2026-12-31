// What a page holds once all that can be freed is freed, and whether it holds more after the same things were done
// again. Used by leaks.mts, which holds this build to limits, and by perf.mts, which compares two builds.
import type { CDPSession, Page } from 'playwright-core';
import type { Place } from '../src/render/state.ts';

export interface Held {
  /** Bytes of the objects, arrays, strings and closures of the page's scripts. */
  readonly heap: number;
  /** Bytes of the rest of that heap: mostly what V8 compiles, and compiles again better, as functions become hot. */
  readonly engine: number;
  /** Bytes of what the browser keeps for its nodes, and of the contents of array buffers. */
  readonly browser: number;
  readonly buffers: number;
  readonly nodes: number;
  readonly listeners: number;
  /** Bytes of the live buffers and textures. */
  readonly gpu: number;
}
export const UNITS: Record<keyof Held, string> = {
  heap: 'B',
  engine: 'B',
  browser: 'B',
  buffers: 'B',
  nodes: '',
  listeners: '',
  gpu: 'B',
};
interface Scope {
  stellune: { renderer: { atmosphere: { version: number } }; state: { place: Place } };
  ledger(): { total: number };
}

/** Bytes by what they are, for what the page itself has made: an object by its constructor, an array by who holds it. */
type Kinds = Map<string, number>;
const OWN = new Set([
  'object',
  'closure',
  'array',
  'string',
  'concatenated string',
  'sliced string',
  'number',
  'bigint',
  'regexp',
  'symbol',
]);
async function objects(cdp: CDPSession): Promise<Kinds> {
  const parts: string[] = [],
    add = (e: { chunk: string }) => void parts.push(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', add);
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', add);
  const { snapshot, nodes, edges, strings } = JSON.parse(parts.join('')) as {
    snapshot: { meta: { node_fields: string[]; node_types: [string[]] } };
    nodes: number[];
    edges: number[];
    strings: string[];
  };
  const { node_fields: fields, node_types } = snapshot.meta,
    [type, name, size, count] = ['type', 'name', 'self_size', 'edge_count'].map((f) => fields.indexOf(f)) as [
      number,
      number,
      number,
      number,
    ];
  const typeOf = (i: number) => node_types[0][nodes[i + type]!]!,
    /** A string is named by what it says, which may be long, and differs from one to the next. */
    label = (i: number) =>
      /string/.test(typeOf(i)) ? 'string' : `${typeOf(i)} ${strings[nodes[i + name]!]!.slice(0, 60)}`,
    holders = new Map<number, number>(),
    kinds: Kinds = new Map();
  // An edge is its type, its name and the node it goes to.
  for (let i = 0, e = 0; i < nodes.length; i += fields.length)
    for (const end = e + 3 * nodes[i + count]!; e < end; e += 3)
      if (!holders.has(edges[e + 2]!)) holders.set(edges[e + 2]!, i);
  for (let i = 0; i < nodes.length; i += fields.length) {
    if (!OWN.has(typeOf(i))) continue;
    const by = holders.get(i),
      kind = typeOf(i) === 'object' || by === undefined ? label(i) : `${label(i)} of ${label(by)}`;
    kinds.set(kind, (kinds.get(kind) ?? 0) + nodes[i + size]!);
  }
  return kinds;
}

/** The page was opened with `countCalls` (measure.mts). */
export async function held(page: Page, cdp: CDPSession): Promise<Held & { readonly kinds: Kinds }> {
  // What finalisers and answers free is collected in the second.
  for (let i = 0; i < 2; i++) {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(100);
  }
  const heap = (await cdp.send('Runtime.getHeapUsage')) as {
    usedSize: number;
    embedderHeapUsedSize?: number;
    backingStorageSize?: number;
  };
  const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters'),
    kinds = await objects(cdp),
    own = [...kinds.values()].reduce((a, b) => a + b, 0);
  return {
    kinds,
    heap: own,
    engine: heap.usedSize - own,
    browser: heap.embedderHeapUsedSize ?? 0,
    buffers: heap.backingStorageSize ?? 0,
    nodes,
    listeners: jsEventListeners,
    gpu: await page.evaluate(() => (window as unknown as Scope).ledger().total),
  };
}

/** What someone does with the panels and the sky, and undoes: everything is as before at the end. By the markup alone,
 *  so that it can be done in an older build as well. */
export const session = (page: Page, times: number) =>
  page.evaluate(async (times) => {
    const frames = async (n = 2) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const click = async (selector: string) => {
      const at = document.querySelector<HTMLElement>(selector);
      if (!at) throw new Error('The page has no ' + selector);
      at.click();
      await frames();
    };
    const input = document.querySelector<HTMLInputElement>('dialog input')!;
    const find = async (name: string) => {
      await click('#search');
      input.value = name;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await frames();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      for (let i = 0; document.querySelector('#target h2')?.textContent !== name; i++) {
        if (i > 600) throw new Error('Not found: ' + name);
        await frames(1);
      }
      await frames();
    };
    for (let i = 0; i < times; i++) {
      for (const button of ['#collapse', '#sessions']) for (let k = 0; k < 2; k++) await click(button);
      for (const box of ['[data-layer="deep"]', '#showLabels', '#glare']) for (let k = 0; k < 2; k++) await click(box);
      await click('#next');
      await click('#previous');
      for (const name of ['Jupiter', 'Sirius', 'Moon']) await find(name);
      await click('#target > button');
    }
  }, times);

/** To another place and back, each time with the tables of its air made anew. */
export const journey = (page: Page, times: number) =>
  page.evaluate(async (times) => {
    const { renderer, state } = (window as unknown as Scope).stellune,
      home = state.place.site;
    const go = async (site: Place['site']) => {
      const { version } = renderer.atmosphere,
        until = performance.now() + 240_000;
      state.place.site = site;
      while (renderer.atmosphere.version === version) {
        if (performance.now() > until) throw new Error('The place was not reached');
        await new Promise((done) => setTimeout(done, 50));
      }
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    };
    for (let i = 0; i < times; i++) {
      await go({ latitude: 49.8397, longitude: 24.0297, height: 296 });
      await go({ ...home });
    }
  }, times);

/** What one more time of it leaves behind, and which objects most of that are. Something made once and kept, as a cache
 *  is, comes in one half of the times and not in both: the lesser half counts. The engine and the browser also keep a few bytes
 *  now and then, and two such may fall into both halves. So while `doubt` finds too much left, up to MORE halves follow: what
 *  is left behind each time is in each of them. */
export async function growth(
  page: Page,
  cdp: CDPSession,
  act: (page: Page, times: number) => Promise<void>,
  { warm, times }: { warm: number; times: number },
  doubt: (left: Held) => boolean = () => false,
): Promise<{ left: Held; most: [kind: string, bytes: number][] }> {
  await act(page, warm);
  const seen = [await held(page, cdp)];
  /** The least that any half has left, by what `of` counts. */
  const least = (of: (at: (typeof seen)[0]) => number) => {
    const counts = seen.map(of);
    return Math.max(0, Math.min(...counts.slice(1).map((n, k) => n - counts[k]!))) / times;
  };
  const left = () =>
    Object.fromEntries(
      (Object.keys(UNITS) as (keyof Held)[]).map((key) => [key, least((at) => at[key])]),
    ) as unknown as Held;
  for (let half = 0; half < 2 || (half < 2 + MORE && doubt(left())); half++) {
    await act(page, times);
    seen.push(await held(page, cdp));
  }
  return {
    left: left(),
    most: [...seen.at(-1)!.kinds.keys()]
      .map((kind): [string, number] => [kind, least((at) => at.kinds.get(kind) ?? 0)])
      .filter(([, bytes]) => bytes >= 16)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8),
  };
}
const MORE = 3;
export const SESSIONS = { warm: 8, times: 12 },
  JOURNEYS = { warm: 2, times: 3 };
