import { expect, it } from 'vitest';
import { needed } from '../src/render/gpu.ts';

it('says what each platform needs for WebGPU', () => {
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const ipad =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
  const pixel =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36';
  const fenix = 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0';
  const desktop =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';
  const mac = desktop.replace('Windows NT 10.0; Win64; x64', 'Macintosh; Intel Mac OS X 10_15_7');
  for (const agent of [iphone, ipad]) expect(needed(agent, false)).toMatch(/Safari has since version 26/);
  expect(needed(pixel, true)).toMatch(/Android 12/);
  expect(needed(fenix, false)).toMatch(/in Chrome/);
  expect(needed(mac, true)).toMatch(/driver/);
  expect(needed(desktop, false)).toMatch(/recent Chrome/);
});
