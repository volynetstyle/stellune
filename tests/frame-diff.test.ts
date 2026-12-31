import { expect, it } from 'vitest';
import { compareFrame, type Frame } from '../checks/frame-diff.ts';

function fixture(): Frame {
  const target = () => ({ hash: 'a'.repeat(64), blocks: [2, 3, 4, 5], centroids: [2, 2] });
  return { targets: { scene: target(), points: target(), mask: target() }, adaptation: Array(48).fill(1) };
}
const compare = (mutant: Frame) => compareFrame('fixture', mutant, fixture(), 1).failures;

it('accepts the original and last-bit point blend variation', () => {
  const frame = fixture();
  expect(compare(frame)).toEqual([]);
  frame.targets.points.hash = 'b'.repeat(64);
  frame.targets.points.blocks[0] = 2.001;
  expect(compare(frame)).toEqual([]);
});

it.each(['scene', 'mask', 'points'] as const)('detects a gain error and flux-neutral displacement in %s', (target) => {
  const frame = fixture(),
    t = frame.targets[target];
  t.hash = 'b'.repeat(64);
  t.blocks[3] = 5.1;
  expect(compare(frame)[0]).toContain(target);
  t.blocks[3] = 5;
  t.centroids[0] = 2.1;
  expect(compare(frame)[0]).toContain('centroid');
});

it('detects exposure drift independently of target hashes', () => {
  const frame = fixture();
  frame.adaptation[13] = 1.1;
  expect(compare(frame)[0]).toContain('adaptation');
});

it('takes no aim of the eye from a base that has none, and compares two', () => {
  const [now, base] = [fixture(), fixture()];
  base.adaptation[47] = 0;
  expect(compareFrame('fixture', now, base, 1).failures).toEqual([]);
  now.adaptation[47] = 1.1;
  expect(compare(now)[0]).toContain('adaptation');
});

it('rejects stale summaries, short arrays and non-finite readings even under matching digests', () => {
  const frame = fixture();
  frame.targets.scene.blocks[0] = 1;
  expect(compare(frame)[0]).toContain('inconsistent summary');
  frame.targets.scene.blocks.pop();
  expect(() => compare(frame)).toThrow('blocks');
  const corrupted = fixture();
  corrupted.targets.mask.centroids[0] = NaN;
  expect(() => compare(corrupted)).toThrow('centroids');
  expect(() => compare(JSON.parse(JSON.stringify(corrupted)))).toThrow('centroids');
  const missing = fixture();
  missing.adaptation.pop();
  expect(() => compare(missing)).toThrow('adaptation');
});
