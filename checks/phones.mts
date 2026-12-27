// The published app on real phones at BrowserStack, one of each family of graphics processors (PHONES of
// spec/platforms.ts). Minutes there are counted, so a phone is held for as short as can be: it opens one scene, gives
// its adapter and its picture, and is let go. Nothing is timed.
//   node --experimental-strip-types checks/phones.mts [cell...]      all if none is named
// The keys BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY come from the environment or from .env. Writes
// checks/out/platform-<cell>.json and its picture for platform-report.mts, beside a cell of the same commit on
// SwiftShader; what is published is master.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHONES, type Cell } from '../spec/platforms.ts';
import { glance, type Seen } from './platform-page.ts';

const root = fileURLToPath(new URL('..', import.meta.url)),
  out = join(root, 'checks/out');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const { BROWSERSTACK_USERNAME: user, BROWSERSTACK_ACCESS_KEY: key } = process.env;
if (!user || !key) throw new Error('No BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY');
mkdirSync(out, { recursive: true });

const SITE = 'https://volynetstyle.github.io/stellune/',
  HUB = 'https://hub-cloud.browserstack.com/wd/hub/session',
  /** As many as the plan runs at once. */
  TOGETHER = 5;
async function ask<T>(method: string, path: string, body?: unknown): Promise<T> {
  const answer = await fetch(HUB + path, {
      method,
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${user}:${key}`).toString('base64'),
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(150_000),
    }),
    text = await answer.text();
  let value: { error?: string; message?: string } | null;
  try {
    ({ value } = JSON.parse(text) as { value: typeof value });
  } catch {
    throw new Error(`${answer.status} ${text.slice(0, 200)}`);
  }
  if (value?.error) throw new Error(`${value.error}: ${value.message?.slice(0, 300)}`);
  return value as T;
}

async function look({ cell, browser, phone, scenes }: Cell) {
  const from = Date.now();
  let seen: Seen[] = [],
    failed: string | undefined,
    session: string | undefined;
  try {
    ({ sessionId: session } = await ask<{ sessionId: string }>('POST', '', {
      capabilities: {
        alwaysMatch: {
          browserName: browser,
          'bstack:options': {
            deviceName: phone!.device,
            osVersion: phone!.os,
            realMobile: 'true',
            sessionName: cell,
            video: 'false',
            idleTimeout: 90,
          },
        },
      },
    }));
    await ask('POST', `/${session}/timeouts`, { script: 90_000, pageLoad: 45_000 });
    // A light page of the same site, to open the app in its frame.
    await ask('POST', `/${session}/url`, { url: SITE + 'about/' });
    const answer = await ask<Seen[] | string>('POST', `/${session}/execute/async`, {
      script: glance(scenes![0] as 'day', new URL(SITE).pathname),
      args: [],
    });
    if (typeof answer === 'string') throw new Error(answer);
    seen = answer;
  } catch (error) {
    failed = (error as Error).message;
  } finally {
    if (session) await ask('DELETE', '/' + session).catch(() => undefined);
  }
  const seconds = (Date.now() - from) / 1000;
  for (const s of seen) {
    if (s.shot)
      writeFileSync(join(out, `platform-${cell}-${s.scene}.png`), Buffer.from(s.shot.split(',')[1]!, 'base64'));
    delete s.shot;
  }
  writeFileSync(
    join(out, `platform-${cell}.json`),
    JSON.stringify({ cell, browser, phone, answered: seen.length > 0, failed, seconds, seen }, null, 1),
  );
  const [s] = seen;
  console.log(
    `${cell}: ${failed ?? `${s!.state} after ${(s!.after / 1000).toFixed(0)} s`}, ` +
      `${s?.adapter ? `${s.adapter.vendor}/${s.adapter.architecture}` : 'no adapter'}, held for ${seconds.toFixed(0)} s`,
  );
}

const named = process.argv.slice(2),
  waiting = PHONES.filter((c) => !named.length || named.includes(c.cell));
if (!waiting.length) throw new Error('No such phone: ' + named.join(', '));
await Promise.all(
  Array.from({ length: TOGETHER }, async () => {
    for (let cell; (cell = waiting.shift());) await look(cell);
  }),
);
