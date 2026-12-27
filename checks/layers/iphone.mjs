import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { distSite } from '../dist-server.ts';
mkdirSync('checks/out', { recursive: true });
execFileSync('openssl', 'req -x509 -newkey rsa:2048 -nodes -days 2 -keyout key.pem -out cert.pem -subj /CN=bs-local.com -addext subjectAltName=DNS:bs-local.com'.split(' '), { stdio: 'ignore' });
const site = distSite(), asked = [];
const server = createServer({ key: readFileSync('key.pem'), cert: readFileSync('cert.pem') }, (q, r) => { asked.push(q.url.slice(0, 60)); site(q, r); }).listen(4175);
server.on('tlsClientError', (e) => asked.push('TLS ' + e.code));
const { BROWSERSTACK_USERNAME: u, BROWSERSTACK_ACCESS_KEY: k, TUNNEL } = process.env, H = 'https://hub-cloud.browserstack.com/wd/hub/session';
const ask = async (method, path, body) => { const r = await fetch(H + path, { method, headers: { Authorization: 'Basic ' + Buffer.from(`${u}:${k}`).toString('base64'), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const { value } = JSON.parse(await r.text()); if (value?.error) throw new Error(value.error + ' ' + value.message?.slice(0, 200)); return value; };
const { sessionId: s } = await ask('POST', '', { capabilities: { alwaysMatch: { browserName: 'safari', acceptInsecureCerts: true, 'bstack:options': { deviceName: 'iPhone 17', osVersion: '26', realMobile: 'true', sessionName: 'tunnel', video: 'false', idleTimeout: 90, local: 'true', localIdentifier: TUNNEL } } } });
const run = (script) => ask('POST', `/${s}/execute/sync`, { script, args: [] }), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const Q = '?t=2026-06-21T09:30:00Z&az=180&el=25&fov=80&rate=0&labels=0&land=field&terrain=0&presentation=native';
try {
  await ask('POST', `/${s}/url`, { url: 'https://bs-local.com:4175/about/' });
  console.log('top', await run('return [location.href, isSecureContext, document.title, !!navigator.gpu]'));
  await run(`const f = document.createElement('iframe'); f.id = 'f'; f.onload = () => (window.loaded = (window.loaded || 0) + 1); f.src = '/sky/${Q}'; document.body.replaceChildren(f);`);
  await wait(6000);
  console.log('frame', await run(`const f = document.getElementById('f'); let href, body; try { href = f.contentWindow.location.href; body = f.contentDocument.body.innerText.slice(0, 200) + ' ' + JSON.stringify({ ...f.contentDocument.body.dataset }); } catch (e) { href = String(e); } return [href, body, window.loaded]`));
  console.log('asked', asked.length, asked.slice(0, 40).join(' '));
  await ask('POST', `/${s}/url`, { url: 'https://bs-local.com:4175/sky/' + Q });
  for (let i = 0; i < 12; i++) { const d = await run('return [location.href.slice(0, 60), { ...document.body.dataset }]'); if (d[1].ready || d[1].error || i === 11) { console.log('own tab', JSON.stringify(d)); break; } await wait(2500); }
  await wait(3000); writeFileSync('checks/out/iphone.png', Buffer.from(await ask('GET', `/${s}/screenshot`), 'base64'));
  console.log('asked', asked.length, asked.slice(-12).join(' '));
} finally { await ask('DELETE', '/' + s).catch(() => {}); }
process.exit(0);
