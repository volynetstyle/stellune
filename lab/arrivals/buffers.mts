// Which array buffers a journey and back leaves behind, if any (checks/leaks.mts), in one build or another: the bytes of all of them
// after every three journeys, and those of a size that has come or gone, with who holds them.
//   node --experimental-strip-types lab/arrivals/buffers.mts [checkout]
import { resolve } from 'node:path';
import type { CDPSession } from 'playwright-core';
import { launchChrome, root } from '../../checks/browser.mts';
import { Builds, countCalls, openScene } from '../../checks/measure.mts';
import { journey, session } from '../../checks/memory.mts';

const build = resolve(process.argv[2] ?? root);
async function buffers(cdp: CDPSession) {
  const parts: string[] = [],
    add = (e: { chunk: string }) => void parts.push(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', add);
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', add);
  const { snapshot, nodes, edges, strings } = JSON.parse(parts.join(''));
  const fields: string[] = snapshot.meta.node_fields,
    types: string[] = snapshot.meta.node_types[0],
    edgeTypes: string[] = snapshot.meta.edge_types[0],
    [type, name, size, count] = ['type', 'name', 'self_size', 'edge_count'].map((f) => fields.indexOf(f)) as number[];
  const holders = new Map<number, [number, string][]>();
  for (let i = 0, e = 0; i < nodes.length; i += fields.length)
    for (const end = e + 3 * nodes[i + count!]; e < end; e += 3) {
      const kind = edgeTypes[edges[e]]!,
        by = kind === 'element' || kind === 'hidden' ? `[${edges[e + 1]}]` : strings[edges[e + 1]];
      if (kind === 'weak') continue;
      const all = holders.get(edges[e + 2]) ?? [];
      if (all.length < 3) all.push([i, by]);
      holders.set(edges[e + 2], all);
    }
  const label = (i: number) => `${types[nodes[i + type!]]}:${String(strings[nodes[i + name!]]).slice(0, 40)}`;
  /** Who holds it, five steps up. */
  const way = (i: number) => {
    const out: string[] = [],
      seen = new Set([i]);
    for (let k = 0; k < 6; k++) {
      const next = holders.get(i)?.find(([h]) => !seen.has(h));
      if (!next) break;
      out.push(`.${String(next[1]).slice(0, 30)} < ${label(next[0])}`);
      seen.add((i = next[0]));
    }
    return out.join(' ');
  };
  const out = new Map<string, number>();
  for (let i = 0; i < nodes.length; i += fields.length)
    if (String(strings[nodes[i + name!]]).includes('ArrayBufferData')) {
      const key = `${nodes[i + size!]} B ${way(i)}`;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
  return out;
}
const builds = new Builds(),
  browser = await launchChrome();
try {
  const { page } = await openScene(
    browser,
    await builds.url(build),
    't=2026-08-12T21:30:00Z&az=180&el=50&fov=100&rate=0',
    { width: 1280, height: 720, ratio: 1 },
    { init: [countCalls], draw: false },
  );
  const cdp = await page.context().newCDPSession(page);
  await page.waitForTimeout(3000);
  await page.evaluate(() => (globalThis as any).releaseTables?.());
  // As the check comes to its journeys.
  await session(page, 8);
  await journey(page, 2);
  let last: Map<string, number> | undefined;
  for (let i = 0; i < 9; i++) {
    if (i) await journey(page, 3);
    for (let k = 0; k < 2; k++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await page.waitForTimeout(100);
    }
    const { backingStorageSize } = (await cdp.send('Runtime.getHeapUsage')) as { backingStorageSize?: number },
      now = await buffers(cdp);
    console.log(`after ${2 + 3 * i} journeys: ${backingStorageSize} B`);
    if (last)
      for (const key of new Set([...last.keys(), ...now.keys()])) {
        const by = (now.get(key) ?? 0) - (last.get(key) ?? 0);
        if (by) console.log(`   ${by > 0 ? '+' : ''}${by} of ${key}`);
      }
    last = now;
  }
} finally {
  await browser.close();
  await builds.close();
}
process.exit(0);
