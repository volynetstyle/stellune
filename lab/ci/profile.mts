// STELLUNE_PROFILE=1: what every page of a check gives the GPU to do. For each label of a submission, how often and how
// long the GPU was busy with it (from the end of the one before), and the wall clock of the page beside it.
import type { Browser, Page } from 'playwright-core';

export function profiled(browser: Browser): Browser {
  const t0 = Date.now(), total = new Map<string, [number, number]>(), open = new Set<Page>();
  let busy = 0, loads = 0;
  const script = () => {
    const w = window as any;
    if (w.spent) return;
    const spent: Record<string, [number, number]> = (w.spent = {});
    if (!('GPUDevice' in window)) return;
    const names = new WeakMap<object, string>();
    const E = GPUDevice.prototype.createCommandEncoder;
    GPUDevice.prototype.createCommandEncoder = function (d) {
      const e = E.call(this, d);
      names.set(e, d?.label || 'encoder without a name');
      return e;
    };
    const F = GPUCommandEncoder.prototype.finish;
    GPUCommandEncoder.prototype.finish = function (d) {
      const b = F.call(this, d);
      names.set(b, names.get(this) ?? '?');
      return b;
    };
    const add = (name: string, ms: number) => {
      const s = (spent[name] ??= [0, 0]);
      s[0]++;
      s[1] += ms;
    };
    let last = 0;
    const S = GPUQueue.prototype.submit, D = GPUQueue.prototype.onSubmittedWorkDone;
    GPUQueue.prototype.submit = function (list) {
      const all = [...list], name = all.map((b) => names.get(b) ?? '?').join('+'), at = performance.now();
      S.call(this, all);
      void D.call(this).then(() => {
        const done = performance.now();
        add(name, done - Math.max(at, last));
        last = done;
      }, () => {});
    };
    let compiling = 0, since = 0;
    for (const kind of ['createComputePipelineAsync', 'createRenderPipelineAsync'] as const) {
      const P = GPUDevice.prototype[kind] as any;
      (GPUDevice.prototype as any)[kind] = async function (d: any) {
        if (!compiling++) since = performance.now();
        try { return await P.call(this, d); } finally { if (!--compiling) add('pipelines', performance.now() - since); }
      };
    }
    const watch = () => {
      if (document.body?.dataset.ready || document.body?.dataset.error) add('load, to ready', performance.now());
      else setTimeout(watch, 50);
    };
    watch();
  };
  const collect = async (page: Page) => {
    try {
      const spent = (await page.evaluate(() => (window as any).spent)) as Record<string, [number, number]> | undefined;
      for (const [k, [n, ms]] of Object.entries(spent ?? {})) {
        const s = total.get(k) ?? [0, 0];
        total.set(k, [s[0] + n, s[1] + ms]);
        if (k === 'load, to ready') loads += n;
        else if (k !== 'pipelines') busy += ms;
      }
    } catch { /* the page is gone */ }
  };
  const follow = async (page: Page) => {
    await page.addInitScript(script);
    open.add(page);
    const go = page.goto.bind(page), close = page.close.bind(page);
    page.goto = async (...a) => { await collect(page); return go(...a); };
    page.close = async (...a) => { await collect(page); open.delete(page); return close(...a); };
    return page;
  };
  const newPage = browser.newPage.bind(browser), newContext = browser.newContext.bind(browser), close = browser.close.bind(browser);
  browser.newPage = async (...a) => follow(await newPage(...a));
  browser.newContext = async (...a) => {
    const c = await newContext(...a), own = c.newPage.bind(c);
    c.newPage = async () => follow(await own());
    return c;
  };
  browser.close = async (...a) => {
    for (const page of open) await collect(page);
    const wall = (Date.now() - t0) / 1000;
    console.log(`PROFILE wall ${wall.toFixed(0)} s, GPU busy ${(busy / 1000).toFixed(0)} s, ${loads} loads`);
    for (const [k, [n, ms]] of [...total].sort((x, y) => y[1][1] - x[1][1]).slice(0, 14)) if (ms > 500) console.log(`PROFILE ${(ms / 1000).toFixed(1).padStart(8)} s ×${String(n).padEnd(5)} ${k}`);
    return close(...a);
  };
  return browser;
}
