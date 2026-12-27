// node probe.mjs <name> chrome|phone [device os]: saves what the page's probe has read to checks/out/probe/<name>/.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { distSite } from '../dist-server.ts';
import { probe } from './probe-page.js';
const [name, how, deviceName, osVersion] = process.argv.slice(2), folder = `checks/out/probe/${name}`;
mkdirSync(folder, { recursive: true });
let finished; const done = new Promise((r) => (finished = r)), t0 = Date.now();
const server = createServer(distSite((path, request, response) => {
  if (path === '/probe-host/') { response.setHeader('Content-Type', 'text/html'); response.end(`<!doctype html><meta name="viewport" content="width=700"><body><iframe style="width:640px;height:360px;border:0" src="/sky/?t=2026-06-21T09:30:00Z&az=180&el=25&fov=80&rate=0&labels=0&land=field&terrain=0&presentation=native"></iframe>`); return true; }
  if (path === '/probe-old/') { const at = (f) => readFileSync(new URL(f, import.meta.url), 'utf8'); response.end([at('../../src/render/shaders/common.wgsl'), at('../../src/render/shaders/atmosphere.wgsl'), at('old-lut.txt')].join('\n')); return true; }
  if (!path.startsWith('/probe/')) return false;
  const what = path.slice(7), parts = [];
  request.on('data', (p) => parts.push(p)); request.on('end', () => { response.end(); const all = Buffer.concat(parts); if (what === 'log') console.log(name, 'says', all.toString().slice(0, 600)); else if (what === 'done') finished(true); else { writeFileSync(join(folder, what + '.bin'), all); console.log(name, what, all.length, ((Date.now() - t0) / 1000).toFixed(0) + ' s'); } });
  return true;
}, `<script>(${probe.toString()})()</script>`));
await new Promise((r) => server.listen(4174, r));
const page = 'http://localhost:4174/probe-host/', late = (s) => new Promise((r) => setTimeout(() => r(false), s * 1000));
let whole;
if (how === 'chrome') {
  const flags = '--no-sandbox --enable-unsafe-webgpu --ignore-gpu-blocklist --use-webgpu-adapter=swiftshader --use-vulkan=swiftshader --use-angle=swiftshader --enable-unsafe-swiftshader --enable-features=Vulkan --disable-gpu-watchdog'.split(' ');
  const child = spawn('google-chrome', ['--headless=new', '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'p-')), '--no-first-run', '--window-size=1000,700', ...flags, page], { stdio: 'ignore' });
  whole = await Promise.race([done, late(240)]); child.kill();
} else {
  const { BROWSERSTACK_USERNAME: u, BROWSERSTACK_ACCESS_KEY: k, TUNNEL } = process.env;
  const ask = async (method, path, body) => { const r = await fetch('https://hub-cloud.browserstack.com/wd/hub/session' + path, { method, headers: { Authorization: 'Basic ' + Buffer.from(`${u}:${k}`).toString('base64'), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const { value } = JSON.parse(await r.text()); if (value?.error) throw new Error(value.error + ' ' + value.message?.slice(0, 300)); return value; };
  const { sessionId } = await ask('POST', '', { capabilities: { alwaysMatch: { browserName: 'chrome', 'bstack:options': { deviceName, osVersion, realMobile: 'true', sessionName: 'layers', video: 'false', idleTimeout: 150, local: 'true', localIdentifier: TUNNEL } } } });
  console.log(name, 'session', ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  try { await ask('POST', `/${sessionId}/url`, { url: page }); whole = await Promise.race([done, late(120)]); } finally { await ask('DELETE', '/' + sessionId).catch(() => {}); }
}
console.log(name, whole ? 'whole' : 'NOT WHOLE'); process.exit(0);
