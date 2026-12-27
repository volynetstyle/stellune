// The built app in one browser on one graphics processor, whichever can open a link: a desktop browser, a simulator, a
// WebView, a phone in a device cloud. The page looks at itself (platform-page.ts) and sends what it saw to the server
// here, so nothing but the opening differs from one platform to the next.
//   pnpm build && node --experimental-strip-types checks/platform.mts --cell=<name> [--browser=<below>] [--exe=path]
//     [--flags="..."] [--port=4174] [--minutes=12]
// The browser and the flags of a cell of spec/platforms.ts are taken from there.
// chrome, edge, firefox, safari    on this machine; chrome also for any other Chromium by --exe
// ios                              Safari in the booted simulator
// android, webview                 Chrome and the system's WebView on the device that adb sees
// none                             opened by something else, this only listens
// Writes checks/out/platform-<cell>.json and its pictures, and fails only if the page has not answered: whether the
// answer is a good one is judged beside the others' (platform-report.mts).
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELLS } from '../spec/platforms.ts';
import { hook, host, type Seen } from './platform-page.ts';

const root = fileURLToPath(new URL('..', import.meta.url)),
  dist = join(root, 'dist'),
  out = join(root, 'checks/out');
const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const cell = option('cell') ?? 'here',
  known = CELLS.find((c) => c.cell === cell),
  browser = option('browser') ?? known?.browser ?? 'chrome',
  flags = (option('flags') ?? known?.flags ?? '').split(' ').filter(Boolean);
const port = Number(option('port') ?? 4174);
if (!existsSync(join(dist, 'sky/index.html'))) throw new Error('No dist/: run pnpm build');
mkdirSync(out, { recursive: true });

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
/** What came from the page so far, by scene. */
const seen: Seen[] = [];
let asked = false,
  finished!: () => void;
const whole = new Promise<void>((done) => (finished = done));
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname);
  if (request.method === 'POST') {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      response.end();
      const said = JSON.parse(Buffer.concat(parts).toString()) as Seen | { done: true };
      if ('done' in said) return finished();
      const { shot, ...rest } = said;
      if (shot)
        writeFileSync(join(out, `platform-${cell}-${said.scene}.png`), Buffer.from(shot.split(',')[1]!, 'base64'));
      seen.push(rest);
      console.log(`${said.scene}: ${said.state} after ${(said.after / 1000).toFixed(1)} s, ${said.frames} frames`);
      for (const error of said.errors) console.log('  ' + error.slice(0, 400));
    });
    return;
  }
  if (path === '/platform/') {
    asked = true;
    response.setHeader('Content-Type', TYPES['.html']!);
    return response.end(host());
  }
  let file = normalize(join(dist, path));
  if (!file.startsWith(dist)) return response.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) return response.writeHead(404).end();
  response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
  if (file.endsWith('.html'))
    return response.end(
      readFileSync(file, 'utf8').replace('<head>', () => `<head><script>(${hook.toString()})()</script>`),
    );
  createReadStream(file).pipe(response);
});
await new Promise<void>((ready) => server.listen(port, '0.0.0.0', ready));
const url = `http://localhost:${port}/platform/`;

const run = (file: string, ...args: string[]) => execFileSync(file, args, { encoding: 'utf8' }).trim();
const started: ChildProcess[] = [];
const start = (file: string, ...args: string[]) => {
  // STELLUNE_CHROME_LOG=1 (checks/browser.mts): the browser's own log.
  const child = spawn(file, args, { stdio: process.env.STELLUNE_CHROME_LOG ? 'inherit' : 'ignore' });
  child.on('error', (error) => console.log('not started: ' + error.message));
  started.push(child);
};
const { platform } = process;
const found = (...paths: string[]) => {
  const path = option('exe') ?? paths.find((p) => existsSync(p));
  if (!path) throw new Error(`No ${browser} in ${paths.join(', ')}`);
  return path;
};
const profile = () => mkdtempSync(join(tmpdir(), 'stellune-'));
const chromium = (path: string) =>
  start(
    path,
    '--headless=new',
    '--user-data-dir=' + profile(),
    '--no-first-run',
    '--no-default-browser-check',
    '--force-color-profile=srgb',
    '--window-size=1000,700',
    ...(process.env.STELLUNE_CHROME_LOG ? ['--enable-logging=stderr', '--v=0'] : []),
    ...flags,
    url,
  );
const adb = (...args: string[]) => run('adb', ...args);

const open: Record<string, () => void> = {
  chrome: () =>
    chromium(
      found(
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        '/usr/bin/google-chrome',
      ),
    ),
  edge: () =>
    chromium(
      found(
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        '/usr/bin/microsoft-edge',
      ),
    ),
  firefox: () => {
    const folder = profile();
    // Where it is not on by itself yet, and no pages of its own on the first run.
    writeFileSync(
      join(folder, 'user.js'),
      [
        ['dom.webgpu.enabled', true],
        ['gfx.webgpu.ignore-blocklist', true],
        ['browser.shell.checkDefaultBrowser', false],
        ['browser.aboutwelcome.enabled', false],
        ['datareporting.policy.dataSubmissionEnabled', false],
      ]
        .map(([name, value]) => `user_pref("${name}", ${value});\n`)
        .join(''),
    );
    const exe = found(
      '/Applications/Firefox.app/Contents/MacOS/firefox',
      'C:/Program Files/Mozilla Firefox/firefox.exe',
      '/usr/bin/firefox',
    );
    start(exe, '-no-remote', '-profile', folder, ...flags, url);
  },
  safari: () => void run('open', '-a', option('exe') ?? 'Safari', url),
  ios: () => void run('xcrun', 'simctl', 'openurl', 'booted', url),
  android: () => {
    const app = option('exe') ?? 'com.android.chrome';
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
    // Chrome reads its flags from here for the app that is being debugged.
    adb('shell', `echo "_ --disable-fre --no-first-run ${flags.join(' ')}" > /data/local/tmp/chrome-command-line`);
    adb('shell', 'am', 'set-debug-app', '--persistent', app);
    adb('shell', 'am', 'force-stop', app);
    adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-p', app, '-d', url);
  },
  webview: () => {
    const app = option('exe') ?? 'org.chromium.webview_shell';
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
    adb('shell', `echo "_ ${flags.join(' ')}" > /data/local/tmp/webview-command-line`);
    adb('shell', 'am', 'force-stop', app);
    adb('shell', 'am', 'start', '-n', app + '/.WebViewBrowserActivity', '-d', url);
  },
  /** Something else opens it, and this only listens. */
  none: () => console.log('Open ' + url),
};
if (!open[browser]) throw new Error('No such browser: ' + browser);
const from = Date.now();
open[browser]();
// A phone that has only just started loses the first link.
if (browser === 'android' || browser === 'webview' || browser === 'ios')
  setInterval(() => {
    if (!asked) open[browser]!();
  }, 40_000).unref();
const LIMIT = Number(option('minutes') ?? 12) * 60_000;
const answered = await Promise.race([
  whole.then(() => true),
  new Promise<false>((late) => setTimeout(() => late(false), LIMIT).unref()),
]);
for (const child of started) child.kill();
if (!answered && browser === 'android')
  writeFileSync(
    join(out, `platform-${cell}-screen.png`),
    execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 2 ** 26 }),
  );
writeFileSync(
  join(out, `platform-${cell}.json`),
  JSON.stringify(
    { cell, browser, exe: option('exe'), flags, platform, answered, seconds: (Date.now() - from) / 1000, seen },
    null,
    1,
  ),
);
const { agent, adapter, less } = seen[0] ?? {};
console.log(`\n${cell}: ${agent ?? 'the page has not answered'}\n${JSON.stringify(adapter ?? null)}`);
if (less) console.log('in compatibility mode: ' + JSON.stringify(less));
if (!answered) console.log('NOT WHOLE');
process.exit(answered ? 0 : 1);
