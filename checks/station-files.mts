// The way of the space station out of tests/fixtures, as the branch data/orbits would give it: no check depends on the day, and
// none asks the network.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { BrowserContext } from 'playwright-core';
import { Orbit, readOrbit } from '../src/astro/orbit.ts';
import { nearOf } from '../tools/orbits/near.ts';
import { root } from './browser.mts';

export const STATION_FILE = 'iss-2026-12-28-fixture.sorb';
const bytes = readFileSync(root + 'tests/fixtures/iss.sorb'),
  pieces = readOrbit(new Uint8Array(bytes).buffer);
export const STATION_WAY = new Orbit(pieces);
const manifest = {
  frame: 'EME2000',
  chunks: [
    {
      file: STATION_FILE,
      start: pieces[0]!.from,
      end: pieces.at(-1)!.to,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  ],
};

/** Answers the pages of a context with it. The names of the files that they ask for, in their order, go into the list. */
export async function playStation(context: BrowserContext) {
  const asked: string[] = [];
  await context.route(
    (at) => at.hostname === 'raw.githubusercontent.com',
    (route) => {
      const name = route.request().url().split('/').at(-1)!;
      asked.push(name);
      const headers = { 'Access-Control-Allow-Origin': '*' };
      return route.fulfill(name === 'manifest.json' ? { json: manifest, headers } : { body: bytes, headers });
    },
  );
  return asked;
}

/** Answers the pages of a context with the file of the days around now, as the site has it. The list grows with each question. */
export async function playNear(context: BrowserContext) {
  const asked: string[] = [],
    near = gzipSync(nearOf(pieces, pieces[0]!.from, pieces.at(-1)!.to).bytes);
  await context.route('**/data/station.bin', (route) => {
    asked.push(route.request().url());
    return route.fulfill({ body: near, contentType: 'application/octet-stream' });
  });
  return asked;
}
