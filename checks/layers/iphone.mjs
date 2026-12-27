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
  const alert = (args) => ask('POST', `/${s}/execute/sync`, { script: 'mobile: alert', args: [args] }).catch((e) => e.message.slice(0, 120));
  const from = Date.now(), t = () => ((Date.now() - from) / 1000).toFixed(1) + ' s';
  let ok = false;
  for (let round = 0; round < 4 && !ok; round++) {
    // By turns: the message of the link, and a press on the link itself.
    console.log('link', t(), JSON.stringify(await run(round % 2 ? 'setDetailsVisibility(true); [...document.querySelectorAll("a")].find((a) => /visitInsecure/.test(a.getAttribute("onclick") || a.getAttribute("href"))).click(); return 2' : 'window.webkit.messageHandlers.warningPageCommand.postMessage("visitInsecureWebsite"); return 1').catch((e) => e.message.slice(0, 120))));
    for (let n = 0; n < 6 && !ok; n++) {
      const buttons = await alert({ action: 'getButtons' });
      console.log('alert buttons', t(), JSON.stringify(buttons));
      if (Array.isArray(buttons)) {
        console.log('alert press', t(), JSON.stringify(await alert({ action: 'accept', buttonLabel: buttons.find((b) => /visit/i.test(b)) })));
        ok = await until('after the link ' + t());
        break;
      }
      await wait(1000);
    }
  }
  if (!ok) {
    console.log('native', JSON.stringify(await ask('POST', `/${s}/context`, { name: 'NATIVE_APP' }).catch((e) => e.message)));
    console.log('source', String(await ask('GET', `/${s}/source`).catch((e) => e.message)).match(/<XCUIElementType(Alert|Button|StaticText|Link)[^>]*(name|label)="[^"]*"/g)?.map((x) => x.replace(/.*Type(\w+).*(?:name|label)="([^"]*)"/, '$1:$2')).join(' ; '));
  }
  if (ok) console.log('page', JSON.stringify(await run('return [document.title, isSecureContext, !!navigator.gpu]')));
  console.log('asked', asked.length, asked.slice(0, 20).join(' '));
  writeFileSync('checks/out/iphone.png', Buffer.from(await ask('GET', `/${s}/screenshot`), 'base64'));
} finally { await ask('DELETE', '/' + s).catch(() => {}); }
process.exit(0);
