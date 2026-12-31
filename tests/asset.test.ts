// The files the app reads are the ones it was built with, or none.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verified, type Asset } from '../src/asset.ts';
import { root, ROOTS, type RootId } from '../src/roots.ts';
import { projectPath, publicFile } from './helpers.ts';

const ids = Object.keys(ROOTS) as RootId[];

describe('the files asked for by name', () => {
  it.each(ids)('%s is as listed (else: pnpm data:roots)', (id) => {
    const bytes = publicFile(id);
    expect([bytes.byteLength, createHash('sha256').update(new Uint8Array(bytes)).digest('hex')]).toEqual([
      ...ROOTS[id],
    ]);
  });

  it('are all the data there is, but for what a manifest lists and what the app does not read', () => {
    const files = (readdirSync(projectPath('public/data'), { recursive: true }) as string[])
      .map((path) => 'data/' + path.replaceAll('\\', '/'))
      .filter((path) => /\.\w+$/.test(path) && !/\/(hyg|gaia)\/L\d+\/|\/archive\/|\.seph$/.test(path));
    const textures = readdirSync(projectPath('public/textures')).map((name) => 'textures/' + name);
    expect([...files, ...textures].sort()).toEqual([...ids, 'data/licenses.json'].sort());
  });

  it.each(ids)('%s is refused with one wrong bit', async (id) => {
    const asked: boolean[] = [];
    const spoilt = verified(async (path, _signal, _priority, fresh = false) => {
      asked.push(fresh);
      const bytes = publicFile(path);
      new Uint8Array(bytes)[bytes.byteLength >> 1]! ^= 1;
      return bytes;
    });
    await expect(spoilt(root(id))).rejects.toThrow(`${id} failed its checksum`);
    expect(asked).toEqual([false, true]);
  });
});

describe('a verified read', () => {
  const content = new TextEncoder().encode('sky').buffer as ArrayBuffer;
  const sha256 = createHash('sha256').update('sky').digest('hex');
  const asset: Asset = { id: 'a', bytes: 3, sha256 };
  const always = verified(async () => content);

  it('takes a digest whole or by its first 16 digits, and nothing shorter', async () => {
    expect(await always(asset)).toBe(content);
    expect(await always({ ...asset, sha256: sha256.slice(0, 16) })).toBe(content);
    for (const short of ['', sha256.slice(0, 15)])
      await expect(always({ ...asset, sha256: short })).rejects.toThrow('checksum');
  });

  it('refuses another length', async () => {
    await expect(always({ ...asset, bytes: 4 })).rejects.toThrow('checksum');
  });

  it('takes a fresh copy for a bad one, with the same signal and priority', async () => {
    const asked: unknown[] = [],
      { signal } = new AbortController();
    const read = verified(async (...request) => {
      asked.push(request);
      return request[3] ? content : new ArrayBuffer(3);
    });
    expect(await read(asset, signal, 7)).toBe(content);
    expect(asked).toEqual([
      ['a', signal, 7, false],
      ['a', signal, 7, true],
    ]);
  });

  it('passes on the error of the transport and does not ask again', async () => {
    let asked = 0;
    const gone = verified(async () => {
      asked++;
      throw new Error('a unavailable (504)');
    });
    await expect(gone(asset)).rejects.toThrow('a unavailable (504)');
    expect(asked).toBe(1);
  });

  it('gives nothing to a caller that has left', async () => {
    const request = new AbortController();
    const read = verified(async () => {
      request.abort();
      return content;
    });
    await expect(read(asset, request.signal)).rejects.toHaveProperty('name', 'AbortError');
  });
});
