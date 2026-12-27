// The semantic contract holds: the data, spec/semantics.ts and spec/freeze.json agree, every budget is well formed,
// every own error meets its requirement, and every check enforces the observable it is named for.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareFreeze, computeFreeze, readFreeze } from '../spec/freeze.ts';
import { DEEPEST_VIEW, OBSERVABLES, ownError, TERMS, type Observable, type ObservableId } from '../spec/semantics.ts';
import { MIN_FOV } from '../src/render/projection.ts';
import { projectPath } from './helpers.ts';

const entries = Object.entries(OBSERVABLES) as [ObservableId, Observable][];
const casesOf = (o: Observable) => [undefined, ...Object.keys(o.cases ?? {})];

describe('freeze', () => {
  it('spec/freeze.json records the current contract and inputs (run `pnpm freeze` after a deliberate change)', () => {
    const { refused, changed } = compareFreeze(readFreeze(), computeFreeze());
    expect([...refused, ...changed]).toEqual([]);
  });

  it('every ephemeris chunk is the one its manifest names', () => {
    const manifest = JSON.parse(readFileSync(projectPath('public/data/ephemeris/manifest.json'), 'utf8')) as {
      chunks: { file: string; sha256: string; bytes: number }[];
    };
    for (const chunk of manifest.chunks) {
      const bytes = readFileSync(projectPath(`public/data/ephemeris/${chunk.file}`));
      expect({
        file: chunk.file,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      }).toEqual({ file: chunk.file, bytes: chunk.bytes, sha256: chunk.sha256 });
    }
  });
});

describe('contract', () => {
  it('budgets are finite and non-negative, and a checked observable has one', () => {
    for (const [id, o] of entries) {
      for (const subject of casesOf(o)) {
        const budget = { ...o.budget, ...(subject === undefined ? {} : o.cases?.[subject]) };
        for (const key of Object.keys(budget)) expect(TERMS, `${id} ${key}`).toContain(key);
        for (const term of Object.values(budget)) {
          expect(Number.isFinite(term.value) && term.value >= 0, `${id} ${subject ?? ''}`).toBe(true);
          expect(term.note.length, `${id}: every term says why`).toBeGreaterThan(0);
        }
      }
      if (o.check) expect(Object.keys(o.budget).length, `${id} is checked without a budget`).toBeGreaterThan(0);
      expect(o.oracles.length, `${id} has no oracle`).toBeGreaterThan(0);
    }
  });

  it("Stellune's own error meets every requirement, in every case", () => {
    for (const [id, o] of entries) {
      if (!o.requirement) continue;
      for (const subject of casesOf(o)) {
        expect(ownError(id, subject), `${id} ${subject ?? 'default'}`).toBeLessThanOrEqual(o.requirement.value);
      }
    }
  });

  it("the deepest view is the app's", () => {
    const settings = readFileSync(projectPath('src/app/state/settings.ts'), 'utf8');
    const gesture = readFileSync(projectPath('src/app/input/gesture.ts'), 'utf8');
    const controls = readFileSync(projectPath('src/app/input/controls.ts'), 'utf8');
    expect(MIN_FOV).toBe(DEEPEST_VIEW.fovDeg);
    // Deeper views exist on a star alone, whose place and frame never pass through float32.
    expect(settings).toContain("num('fov', 70, q.has('look') ? STAR_FOV : MIN_FOV");
    expect(gesture).toContain('clamp(this.view.fov * factor, this.least');
    expect(controls).toContain(': MIN_FOV * DEG;');
  });

  it('every check enforces the observables that name it', () => {
    for (const [id, o] of entries) {
      if (!o.check) continue;
      const source = readFileSync(projectPath(o.check), 'utf8');
      expect(source, `${o.check} does not use tolerance('${id}')`).toMatch(
        new RegExp(`tolerance\\(\\s*'${id.replace(/\./g, '\\.')}'`),
      );
    }
  });

  it('lists the debt: what is unverified, judged only by peers, or held by allocated terms', () => {
    const unverified = entries.filter(([, o]) => !o.check).map(([id]) => id);
    const peersOnly = entries.filter(([, o]) => o.oracles.every((r) => r.kind === 'peer')).map(([id]) => id);
    let allocated = 0,
      total = 0;
    for (const [, o] of entries) {
      for (const budget of [o.budget, ...Object.values(o.cases ?? {})]) {
        for (const term of Object.values(budget)) {
          total++;
          if (term.basis === 'allocated') allocated++;
        }
      }
    }
    console.log(
      `unverified: ${unverified.join(', ')}\njudged only by peers: ${peersOnly.join(', ')}\nallocated terms: ${allocated} of ${total}`,
    );
    expect(total).toBeGreaterThan(0);
  });
});
