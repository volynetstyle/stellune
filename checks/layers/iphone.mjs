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
const where = () => run('return location.href').catch((e) => 'error ' + e.message);
const until = async (label) => { let at; for (let n = 0; n < 6; n++) { at = await where(); if (at.startsWith('https:')) break; await wait(2000); } console.log(label, at); return at.startsWith('https:'); };
try {
  await ask('POST', `/${s}/url`, { url: 'https://bs-local.com:4175/about/' });
  console.log('opened', await where());
  console.log('controller', JSON.stringify(await run('return [typeof CertificateWarningController, typeof CertificateWarningController === "undefined" ? [] : Object.getOwnPropertyNames(Object.getPrototypeOf(CertificateWarningController)).concat(Object.keys(CertificateWarningController)), document.body.innerText.slice(0, 400), [...document.querySelectorAll("a,button")].map((e) => e.id + "|" + e.className + "|" + e.innerText + "|" + (e.getAttribute("onclick") || e.getAttribute("href")))]').catch((e) => e.message)));
  const from = Date.now();
  console.log('acceptSsl', JSON.stringify(await run('browserstack_executor: {"action": "acceptSsl"}').catch((e) => e.message)), Date.now() - from, 'ms');
  let ok = await until('after acceptSsl');
  if (!ok) { console.log('controller call', JSON.stringify(await run('CertificateWarningController.visitInsecureWebsiteWithTemporaryBypass(); return 1').catch((e) => e.message))); ok = await until('after the controller'); }
  if (!ok) console.log('contexts', JSON.stringify(await ask('GET', `/${s}/contexts`).catch((e) => e.message)));
  if (ok) console.log('page', JSON.stringify(await run('return [document.title, isSecureContext, !!navigator.gpu]')));
  console.log('asked', asked.length, asked.slice(0, 20).join(' '));
  writeFileSync('checks/out/iphone.png', Buffer.from(await ask('GET', `/${s}/screenshot`), 'base64'));
} finally { await ask('DELETE', '/' + s).catch(() => {}); }
process.exit(0);
