import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { planetDetailLevel } from '../src/rendering/planetary/detail.ts';
import { createResourceQueue } from '../src/infrastructure/resources/queue.ts';

test('every bundled planet map has three local JPEG tiers and explicit visual-reference attribution', async () => {
  const manifest = JSON.parse(
    await readFile('public/planetary/appearances.json', 'utf8'),
  ) as Record<
    string,
    {
      quality: string;
      license: string;
      levels: { width: number; bytes: number; url: string; meanLuminance: number }[];
    }
  >;
  assert.deepEqual(Object.keys(manifest).sort(), [
    'Earth',
    'Jupiter',
    'Mars',
    'Mercury',
    'Moon',
    'Neptune',
    'Saturn',
    'Uranus',
    'Venus',
  ]);
  for (const [body, entry] of Object.entries(manifest)) {
    assert.equal(entry.quality, 'visual-reference');
    assert.equal(entry.license, 'CC BY 4.0');
    assert.deepEqual(
      entry.levels.map((level) => level.width),
      [256, 1024, 2048],
    );
    for (const level of entry.levels) {
      assert.ok(level.url.startsWith(`/planetary/textures/${body.toLowerCase()}-`));
      assert.ok(level.meanLuminance > 0 && level.meanLuminance <= 1);
      const bytes = await readFile(`public${level.url}`);
      assert.equal(bytes.length, level.bytes);
      assert.equal(bytes.readUInt16BE(0), 0xffd8);
    }
  }
});

test('detail tiers follow visible projected size, and offscreen planets request no resources', () => {
  for (const [radius, level] of [
    [0, 0],
    [5.9, 0],
    [6, 1],
    [47.9, 1],
    [48, 2],
    [159.9, 2],
    [160, 3],
    [10000, 3],
  ]) {
    assert.equal(planetDetailLevel(radius!, true), level);
    assert.equal(planetDetailLevel(radius!, false), 0);
  }
  assert.equal(planetDetailLevel(NaN, true), 0);
});

test('resource queue caps concurrency, discards cancelled queued work and releases failed slots', async () => {
  const queue = createResourceQueue(2),
    started: number[] = [],
    finish: (() => void)[] = [];
  const signals = Array.from({ length: 5 }, () => new AbortController());
  const promises = signals.map((controller, index) =>
    queue.run(() => {
      started.push(index);
      return new Promise<number>((resolve, reject) => {
        finish[index] = () => (index === 0 ? reject(new Error('fixture failure')) : resolve(index));
      });
    }, controller.signal),
  );
  const rejected = assert.rejects(promises[0]!, /fixture failure/),
    cancelled = assert.rejects(promises[4]!, { name: 'AbortError' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [0, 1]);
  signals[4]!.abort();
  finish[0]!();
  finish[1]!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2, 3]);
  finish[2]!();
  finish[3]!();
  await Promise.all([rejected, cancelled, ...promises.slice(1, 4)]);
  assert.throws(() => createResourceQueue(0), RangeError);
});
