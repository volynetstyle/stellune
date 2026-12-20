// The freeze of the semantic contract (spec/semantics.ts) and of the inputs, and the rules for changing it.
// tools/freeze.mts writes spec/freeze.json from it; tests/semantics.test.ts compares the two.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRAMES,
  INPUTS,
  OBSERVABLES,
  SPECTRUM,
  TIME,
  tolerance,
  type Observable,
  type ObservableId,
} from './semantics.ts';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const FREEZE_PATH = `${root}spec/freeze.json`;

interface FrozenObservable {
  version: number;
  /** SHA-256 of everything that defines the meaning (not the budget, producer or notes). */
  meaning: string;
  oracles: string[];
  /** ε_allowed per case; "default" when no case is named. */
  tolerance: Record<string, number>;
}
export interface Freeze {
  note: string;
  observables: Record<string, FrozenObservable>;
  inputs: Record<string, { sha256: string; bytes: number }>;
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const round = (x: number) => Number(x.toPrecision(12));

/** The text that a change of meaning changes: definitions, frames, time scales and the band grid it relies on. */
export function meaningOf(o: Observable): string {
  return JSON.stringify({
    layer: o.layer,
    meaning: o.meaning,
    unit: o.unit,
    frame: o.frame === undefined ? null : FRAMES[o.frame],
    time: o.time === undefined ? null : TIME[o.time],
    spectrum: o.spectral ? SPECTRUM : null,
    includes: o.includes,
    excludes: o.excludes,
    error: o.error,
  });
}

export function computeFreeze(): Freeze {
  const observables: Record<string, FrozenObservable> = {};
  for (const [id, o] of Object.entries(OBSERVABLES) as [ObservableId, Observable][]) {
    const cases: Record<string, number> = {};
    if (Object.keys(o.budget).length) cases.default = round(tolerance(id));
    for (const name of Object.keys(o.cases ?? {})) cases[name] = round(tolerance(id, name));
    observables[id] = {
      version: o.version,
      meaning: sha256(meaningOf(o)).slice(0, 16),
      oracles: o.oracles.map((r) => `${r.kind}: ${r.name}`),
      tolerance: cases,
    };
  }
  const inputs: Freeze['inputs'] = {};
  for (const path of Object.keys(INPUTS).sort()) {
    const bytes = readFileSync(`${root}${path}`);
    inputs[path] = { sha256: sha256(bytes), bytes: bytes.length };
  }
  return {
    note: 'Written by `pnpm freeze` from spec/semantics.ts and the inputs it lists. Do not edit.',
    observables,
    inputs,
  };
}

export const readFreeze = (): Freeze => JSON.parse(readFileSync(FREEZE_PATH, 'utf8')) as Freeze;

/**
 * Differences between a freeze and the current state, one line each. `refused` are changes `pnpm freeze` will not
 * record: a meaning that changed under the same version, or a version that went down.
 */
export function compareFreeze(frozen: Freeze, now: Freeze): { refused: string[]; changed: string[] } {
  const refused: string[] = [],
    changed: string[] = [];
  for (const id of new Set([...Object.keys(frozen.observables), ...Object.keys(now.observables)])) {
    const a = frozen.observables[id],
      b = now.observables[id];
    if (!a) {
      changed.push(`${id}: new observable`);
      continue;
    }
    if (!b) {
      changed.push(`${id}: removed`);
      continue;
    }
    if (b.version < a.version) refused.push(`${id}: version ${a.version} → ${b.version} goes back`);
    else if (a.meaning !== b.meaning && a.version === b.version) {
      refused.push(
        `${id}: the meaning changed under version ${a.version}; bump its version (results under the old meaning no longer compare) or restore it`,
      );
    } else if (a.version !== b.version) changed.push(`${id}: version ${a.version} → ${b.version}`);
    if (JSON.stringify(a.oracles) !== JSON.stringify(b.oracles))
      changed.push(`${id}: oracles ${JSON.stringify(a.oracles)} → ${JSON.stringify(b.oracles)}`);
    for (const name of new Set([...Object.keys(a.tolerance), ...Object.keys(b.tolerance)])) {
      const x = a.tolerance[name],
        y = b.tolerance[name];
      if (x === y) continue;
      const how = x === undefined ? 'added' : y === undefined ? 'removed' : y > x ? 'LOOSENED' : 'tightened';
      changed.push(`${id} [${name}]: tolerance ${x ?? '—'} → ${y ?? '—'} (${how})`);
    }
  }
  for (const path of new Set([...Object.keys(frozen.inputs), ...Object.keys(now.inputs)])) {
    const a = frozen.inputs[path],
      b = now.inputs[path];
    if (a?.sha256 !== b?.sha256)
      changed.push(`${path}: ${a ? a.sha256.slice(0, 12) : 'new'} → ${b ? b.sha256.slice(0, 12) : 'removed'}`);
  }
  return { refused, changed };
}
