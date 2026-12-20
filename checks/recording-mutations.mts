// Exercise the exact comparator used by check:invariants without a browser or writes to the recording.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OBSERVABLES } from '../spec/semantics.ts';
import { compareFrame, TARGETS, type Frame } from './frame-diff.ts';
import { SCENES } from './scenes.mts';

const file = process.argv[2] ?? `checks/out/invariants-v${OBSERVABLES['scene.xyzv'].version}/frames.json`;
const data = readFileSync(file);
const { adapter, frames } = JSON.parse(data.toString()) as { adapter: string; frames: Record<string, Frame> };
assert.ok(adapter);
assert.deepEqual(Object.keys(frames).sort(), [...Object.keys(SCENES), 'atlas-wide', 'atlas-zoom'].sort());
const counts = { gain: 0, displacement: 0, adaptation: 0, stale: 0, truncated: 0, invalid: 0 };
const survivors: string[] = [];
for (const [name, frame] of Object.entries(frames)) {
  const compare = (copy: Frame) => compareFrame(name, copy, frame, 80 * 45).failures;
  const copy = structuredClone(frame);
  assert.deepEqual(compare(copy), [], 'Clean control failed: ' + name);
  for (const target of TARGETS) {
    const t = copy.targets[target],
      original = frame.targets[target];
    // Simulate a new pixel digest separately from corrupting the recorded summary under its original digest.
    t.hash = (t.hash[0] === '0' ? '1' : '0') + t.hash.slice(1);
    let brightest = 1;
    for (let i = 1; i < t.blocks.length; i += 4) if (t.blocks[i]! > t.blocks[brightest]!) brightest = i;
    const y = original.blocks[brightest]!;
    t.blocks[brightest] = y ? y * 1.02 : 1;
    if (!compare(copy).some((e) => e.includes(target + ': off by'))) survivors.push(name + ' ' + target + ' gain');
    counts.gain++;
    t.blocks[brightest] = y;
    if (y > 0) {
      const x = (brightest - 1) / 2;
      t.centroids[x]! += 0.1;
      if (!compare(copy).some((e) => e.includes('centroid moved')))
        survivors.push(name + ' ' + target + ' displacement');
      counts.displacement++;
      t.centroids[x] = original.centroids[x]!;
    }
    t.hash = original.hash;
    t.blocks[brightest] = y + 1;
    if (!compare(copy).some((e) => e.includes('inconsistent summary'))) survivors.push(name + ' ' + target + ' stale');
    counts.stale++;
    t.blocks[brightest] = NaN;
    assert.throws(() => compare(copy), /invalid samples/);
    counts.invalid++;
    t.blocks[brightest] = y;
    assert.deepEqual(compare(copy), []);
  }
  copy.adaptation[0]! *= 1.02;
  if (!compare(copy).some((e) => e.includes('adaptation moved'))) survivors.push(name + ' exposure');
  counts.adaptation++;
  copy.adaptation[0] = frame.adaptation[0]!;
  copy.adaptation.pop();
  assert.throws(() => compare(copy), /adaptation: invalid samples/);
  counts.truncated++;
}
assert.ok(data.equals(readFileSync(file)), 'Recording changed during audit');
console.log({ adapter, frames: Object.keys(frames).length, counts, survivors });
assert.deepEqual(survivors, []);
