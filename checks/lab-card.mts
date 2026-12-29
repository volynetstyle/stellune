// What the card adds to a frame: the same view without it and with it, and the share of every node of finder.ts.
import { launchChrome, openSky, startServer } from './browser.mts';
import { pace, pacedScene, type Paced } from './measure.mts';
const [object = 'Jupiter', query = ''] = process.argv.slice(2);
const { server, url } = await startServer(5192), browser = await launchChrome();
type Node = { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: (number | Node)[]; selfSize?: number };
const file = (n: Node) => /\/src\/(.*?)(\?|$)/.exec(n.callFrame.url)?.[1];
const own = (n: Node) => { const f = file(n); return f && /objects\/finder\.ts|ui\/card\.tsx/.test(f) ? `${f.split('/').pop()}:${n.callFrame.lineNumber + 1} ${n.callFrame.functionName || '()'}` : undefined; };
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log('LAB pageerror', e.message));
  await page.addInitScript(pace);
  const cdp = await page.context().newCDPSession(page);
  await openSky(page, `${url}?${query}`, { draw: false });
  await page.waitForTimeout(2000);
  await page.evaluate(() => globalThis.releaseTables?.());
  await cdp.send('HeapProfiler.enable'); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  await pacedScene(page, query);
  const choose = () => page.evaluate(async (object) => {
    const { run } = window as unknown as Paced, $ = (s: string) => document.querySelector<HTMLElement>(s)!;
    const input = $('dialog input') as HTMLInputElement;
    $('#search').click(); input.value = object;
    input.dispatchEvent(new Event('input', { bubbles: true })); await run(4);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    for (let i = 0; i < 1000 && ($('#target').hidden || !$('#target .verdict span').textContent!.trim()); i++) { await run(1); await new Promise((d) => setTimeout(d, 20)); }
    return `${$('#target h2').textContent}: ${$('#target small').textContent} / ${$('#target .verdict span').textContent}`;
  }, object);
  const close = () => page.evaluate(() => document.querySelector<HTMLElement>('#target > button')!.click());
  const time = (frames: number) => page.evaluate(async (frames) => {
    const w = window as unknown as Paced; w.spent = 0; w.timed = true; await w.run(frames); w.timed = false; return w.spent / frames; }, frames);
  const heap = async (frames: number, by?: Map<string, number>) => {
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.startSampling', { samplingInterval: 64, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } as never);
    await page.evaluate((n) => (window as unknown as Paced).run(n), frames);
    const { profile } = (await cdp.send('HeapProfiler.stopSampling')) as unknown as { profile: { head: Node } };
    let total = 0;
    const walk = (n: Node, src: boolean, mine?: string) => {
      const s = src || !!file(n), m = own(n) ?? mine;
      if (s && n.selfSize) { total += n.selfSize; if (m && by) by.set(m, (by.get(m) ?? 0) + n.selfSize / frames); }
      for (const c of (n.children ?? []) as Node[]) walk(c, s, m);
    };
    walk(profile.head, false);
    return total / frames;
  };
  console.log('LAB', await choose());
  await time(3000); await close(); await time(1500);
  const off: number[] = [], on: number[] = [], offB: number[] = [], onB: number[] = [], by = new Map<string, number>();
  for (let i = 0; i < 6; i++) {
    off.push(await time(300)); offB.push(await heap(200));
    await choose(); await time(120);
    on.push(await time(300)); onB.push(await heap(200, i === 5 ? by : undefined));
    if (i < 5) { await close(); await time(60); }
  }
  const mid = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
  console.log(`LAB ${object} | main thread ${mid(off).toFixed(4)} -> ${mid(on).toFixed(4)} ms | garbage ${Math.round(mid(offB))} -> ${Math.round(mid(onB))} B`);
  for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`LAB ${object} heap ${Math.round(v)} B ${k}`);
  await cdp.send('Profiler.start'); const FR = 3000; await time(FR);
  const { profile } = (await cdp.send('Profiler.stop')) as unknown as { profile: { nodes: (Node & { children?: number[] })[]; samples: number[]; timeDeltas: number[] } };
  const parent = new Map<number, number>(), nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of (n.children ?? []) as number[]) parent.set(c, n.id);
  const spent = new Map<string, number>();
  profile.samples.forEach((id, i) => { let at: number | undefined = id, m: string | undefined; while (at !== undefined && !(m = own(nodes.get(at)!))) at = parent.get(at); if (m) spent.set(m, (spent.get(m) ?? 0) + profile.timeDeltas[i]! / FR); });
  for (const [k, v] of [...spent].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`LAB ${object} cpu ${v.toFixed(2)} us ${k}`);
} finally { await browser.close(); await server.close(); }
