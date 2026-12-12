// Records the semantic contract and the inputs in spec/freeze.json.
//
//   node --experimental-strip-types tools/freeze.mts
//
// Run it after a deliberate change: a new or refetched fixture, rebuilt data, a new observable, a changed budget or a
// meaning bumped to a new version. It refuses a meaning that changed under the same version. Everything it records
// shows in the diff of spec/freeze.json, loosened tolerances in capitals.
import { existsSync, writeFileSync } from 'node:fs';
import { compareFreeze, computeFreeze, FREEZE_PATH, readFreeze } from '../spec/freeze.ts';

const now = computeFreeze();
if (existsSync(FREEZE_PATH)) {
  const { refused, changed } = compareFreeze(readFreeze(), now);
  if (refused.length) {
    console.error(`Not frozen:\n  ${refused.join('\n  ')}`);
    process.exit(1);
  }
  console.log(changed.length ? `Recording:\n  ${changed.join('\n  ')}` : 'No change.');
}
writeFileSync(FREEZE_PATH, `${JSON.stringify(now, null, 1)}\n`);
console.log('spec/freeze.json');
