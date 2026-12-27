// The app on real phones at BrowserStack, one of each family of graphics processors (PHONES of
// spec/platforms.ts). Minutes there are counted, so a phone is held for as short as can be: it opens one scene, gives
// its adapter and its picture, and is let go. Nothing is timed.
//   node --experimental-strip-types checks/phones.mts [--tunnel=<identifier>] [cell...]      all if none is named
// It is the published site that they open, or, with --tunnel, the one in dist/, through a BrowserStackLocal that runs on
// this machine under that identifier. So a change can be tried before anybody else has it (platforms.yml does).
// The keys BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY come from the environment or from .env. Writes
// checks/out/platform-<cell>.json and its picture for platform-report.mts, beside a cell of the same commit on
// SwiftShader.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHONES, type Cell } from '../spec/platforms.ts';
import { distSite } from './dist-server.ts';
import { glance, type Seen } from './platform-page.ts';

const root = fileURLToPath(new URL('..', import.meta.url)),
  out = join(root, 'checks/out');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const { BROWSERSTACK_USERNAME: user, BROWSERSTACK_ACCESS_KEY: key } = process.env;
if (!user || !key) throw new Error('No BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY');
mkdirSync(out, { recursive: true });

const tunnel = process.argv.find((a) => a.startsWith('--tunnel='))?.slice(9);
/** WebGPU is there only for a secure page. That is localhost, but an iPhone reaches the tunnel by another name. */
const siteFor = (browser: Cell['browser']) => {
  if (!tunnel) return 'https://volynetstyle.github.io/stellune/';
  return browser === 'safari' ? 'https://bs-local.com:4175/' : 'http://localhost:4174/';
};
if (tunnel) {
  const site = distSite(),
    folder = mkdtempSync(join(tmpdir(), 'stellune-')),
    [secret, certificate] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', secret, '-out', certificate],
      ...['-subj', '/CN=bs-local.com', '-addext', 'subjectAltName=DNS:bs-local.com'],
    ],
    { stdio: 'ignore' },
  );
  createServer(site).listen(4174).unref();
  createSecureServer({ key: readFileSync(secret), cert: readFileSync(certificate) }, site)
    .listen(4175)
    .unref();
}

const HUB = 'https://hub-cloud.browserstack.com/wd/hub/session',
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

/** The certificate of the tunnel is our own, and an iPhone stops at it whatever `acceptInsecureCerts` says. So its
 *  warning is answered as a person would: "visit this website", and the same once more in the question that follows. */
async function trust(session: string, site: string) {
  const run = <T,>(script: string, ...args: unknown[]) => ask<T>('POST', `/${session}/execute/sync`, { script, args });
  let at = '';
  for (let second = 0; second < 30; second++) {
    at = await run<string>('return location.href');
    if (at.startsWith(site)) return;
    // The question comes when it likes, and now and then not at all.
    if (second % 8 === 0)
      await run('window.webkit?.messageHandlers?.warningPageCommand?.postMessage("visitInsecureWebsite")');
    await new Promise((done) => setTimeout(done, 1000));
    await run('mobile: alert', { action: 'accept', buttonLabel: 'Visit Website' }).catch(() => undefined);
  }
  throw new Error('Not the page that was asked for: ' + at);
}

async function look({ cell, browser, phone, scenes }: Cell) {
  const from = Date.now();
  const site = siteFor(browser);
  let seen: Seen[] = [],
    failed: string | undefined,
    session: string | undefined;
  try {
    ({ sessionId: session } = await ask<{ sessionId: string }>('POST', '', {
      capabilities: {
        alwaysMatch: {
          browserName: browser,
          acceptInsecureCerts: !!tunnel,
          'bstack:options': {
            deviceName: phone!.device,
            osVersion: phone!.os,
            realMobile: 'true',
            sessionName: cell,
            video: 'false',
            idleTimeout: 90,
            ...(tunnel && { local: 'true', localIdentifier: tunnel }),
          },
        },
      },
    }));
    await ask('POST', `/${session}/timeouts`, { script: 90_000, pageLoad: 45_000 });
    // A light page of the same site, to open the app in its frame.
    await ask('POST', `/${session}/url`, { url: site + 'about/' });
    if (tunnel && browser === 'safari') await trust(session!, site);
    const answer = await ask<Seen[] | string>('POST', `/${session}/execute/async`, {
      script: glance(scenes![0] as 'day', new URL(site).pathname),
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

const named = process.argv.slice(2).filter((a) => !a.startsWith('--')),
  waiting = PHONES.filter((c) => !named.length || named.includes(c.cell));
if (!waiting.length) throw new Error('No such phone: ' + named.join(', '));
await Promise.all(
  Array.from({ length: TOGETHER }, async () => {
    for (let cell; (cell = waiting.shift());) await look(cell);
  }),
);
