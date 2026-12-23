// Which WebGPU devices Chrome offers under different flags (chrome://gpu and an adapter in a page).
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const base = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-gpu-watchdog'];
const chrome = process.env.CHROME || '/opt/google/chrome/chrome', copy = process.env.CHROME_COPY || '/tmp/chrome-lvp/chrome';
const sets: Record<string, [string, string[]]> = {
  'native, angle vulkan': [chrome, ['--use-vulkan=native', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface']],
  'native, angle vulkan, adapter default': [chrome, ['--use-vulkan=native', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--use-webgpu-adapter=default']],
  'native, angle swiftshader': [chrome, ['--use-vulkan=native', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-features=Vulkan', '--disable-vulkan-surface']],
  'native, gl egl': [chrome, ['--use-vulkan=native', '--use-gl=angle', '--use-angle=gl-egl', '--enable-features=Vulkan', '--disable-vulkan-surface']],
  'copy as SwiftShader': [copy, ['--use-webgpu-adapter=swiftshader', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-features=Vulkan']],
};
for (const [name, [executablePath, args]] of Object.entries(sets)) {
  if (!existsSync(executablePath)) { console.log(name, 'no', executablePath); continue; }
  try {
    const browser = await chromium.launch({ executablePath, headless: true, args: [...base, ...args], timeout: 30_000 });
    const page = await browser.newPage();
    await page.goto('https://localhost.invalid/').catch(() => {});
    await page.route('**/*', (r) => r.fulfill({ body: '<!doctype html><title>x</title>', contentType: 'text/html' }));
    await page.goto('http://localhost:1/');
    const seen = await page.evaluate(async () => {
      const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      const i = a?.info;
      return a && i ? `${i.vendor} ${i.architecture} ${i.device} ${i.description} | ${[...a.features].sort().join(' ')}` : 'none';
    });
    console.log(`#### ${name}\n  adapter: ${seen}`);
    await page.unroute('**/*');
    await page.goto('chrome://gpu').catch((e) => console.log('  ', e.message.split('\n')[0]));
    await page.waitForTimeout(1500);
    const text = await page.evaluate(() => {
      const all = (n: Node): string => [...n.childNodes].map((c) => (c as Element).shadowRoot ? all((c as Element).shadowRoot!) : c.nodeType === 3 ? c.textContent : ['STYLE', 'SCRIPT'].includes((c as Element).tagName) ? '' : all(c) + (/^(DIV|TR|LI|P|H\d|BR)$/.test((c as Element).tagName) ? '\n' : ' ')).join('');
      return all(document.body);
    });
    for (const line of text.split('\n').map((l) => l.trim()).filter((l) => /adapter|vulkan|swiftshader|llvmpipe|webgpu|dawn|GL_RENDERER|Skia Backend|compositing/i.test(l)).slice(0, 40)) console.log('   ', line.slice(0, 220));
    await browser.close();
  } catch (e) {
    console.log(`#### ${name} FAILED: ${(e as Error).message.split('\n').slice(0, 3).join(' | ').slice(0, 400)}`);
  }
}
