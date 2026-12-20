// Debug probe: opens the app at a scene and evaluates an expression against window.stellune. Prints JSON.
//   node --experimental-strip-types checks/probe.mts "<query>" "<expression using s = window.stellune>"
import { launchChrome, startServer } from './browser.mts';

const [query = '', expression = 's.state'] = process.argv.slice(2);
const { server, url } = await startServer(5182);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 400));
  });
  await page.goto(`${url}?${query}&rate=0`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 120_000,
  });
  await page.waitForTimeout(500);
  const result = await page.evaluate(`(async () => { const s = window.stellune; return ${expression}; })()`);
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
  await server.close();
}
