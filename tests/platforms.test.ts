import { describe, expect, it } from 'vitest';
import { SCENES, type Adapter, type Seen } from '../checks/platform-page.ts';
import { against, judge, type Answer } from '../checks/platforms.ts';
import { CELLS, PHONES, REFERENCE, UNTESTED, type Cell } from '../spec/platforms.ts';

const cell: Cell = {
  cell: 'a',
  on: 'ubuntu-latest',
  browser: 'chrome',
  title: '',
  gpu: '',
  adapter: 'mesa/llvmpipe',
  state: 'works',
};
const adapter: Adapter = {
  vendor: 'mesa',
  architecture: 'llvmpipe',
  device: '',
  description: '',
  fallback: true,
  features: [],
  limits: { maxTextureDimension2D: 8192 },
};
const answer = (change: Partial<Seen> = {}): Answer => ({
  cell: 'a',
  answered: true,
  seconds: 1,
  seen: SCENES.map(([scene]) => ({
    scene,
    state: 'ready',
    after: 1,
    frames: 9,
    agent: '',
    screen: '',
    adapter,
    errors: [],
    picture: [10, 20, 30],
    ...change,
  })),
});
const shown = (change: Partial<Seen>, of: Partial<Cell> = {}) =>
  judge({ ...cell, ...of }, answer(change), answer()).shown;

describe('a cell of the platform matrix', () => {
  it('works with its own adapter and the picture of the reference', () => {
    expect(shown({})).toBe('works');
    expect(shown({ picture: [10.4, 20, 30] })).toBe('works');
  });
  it('does not work with a blank frame, however quiet the app', () => {
    expect(shown({ picture: [255, 255, 255] })).toBe('broken');
    expect(shown({ picture: undefined })).toBe('broken');
    // One spot, which the mean would hide.
    expect(shown({ picture: [10, 20, 34] })).toBe('broken');
  });
  it('says nothing of its adapter when another one has drawn', () => {
    expect(shown({ adapter: { ...adapter, vendor: 'google', architecture: 'swiftshader' } })).toBe('other');
    expect(shown({}, { limits: { maxTextureDimension2D: 16384 } })).toBe('other');
  });
  it('says nothing of a version when the browser of the machine has answered', () => {
    expect(shown({}, { get: 'chrome@canary' })).toBe('other');
    expect(judge({ ...cell, get: 'chrome@canary' }, { ...answer(), exe: 'chrome' }, answer()).shown).toBe('works');
  });
  it('is broken by an error, a lost device, a late or a missing scene', () => {
    expect(shown({ errors: ['x'] })).toBe('broken');
    expect(shown({ lost: 'unknown: ' })).toBe('broken');
    expect(shown({ state: 'late' })).toBe('broken');
    const short = answer();
    short.seen.pop();
    expect(judge(cell, short, answer()).shown).toBe('broken');
    expect(judge(cell, answer(), undefined).shown).toBe('broken');
  });
  it('refuses only where there is no adapter and the app has said so', () => {
    expect(shown({ state: 'said', adapter: null, message: 'why' })).toBe('refuses');
    expect(shown({ state: 'said', message: 'why' })).toBe('broken');
    expect(judge(cell, undefined, answer()).shown).toBe('absent');
  });
  it('is measured against what is recorded', () => {
    const say = (shown: 'works' | 'refuses' | 'absent', of: Partial<Cell>) =>
      against({ ...cell, ...of }, { shown, why: '' });
    expect(say('works', {})).toBe('as recorded');
    expect(say('refuses', {})).toBe('worse');
    expect(say('works', { state: 'refuses' })).toBe('better');
    expect(say('absent', {})).toBe('worse');
    expect(say('absent', { scarce: true })).toBe('not run');
    expect(say('works', { state: 'broken' })).toBe('better');
    expect(say('absent', { state: 'broken' })).toBe('as recorded');
    expect(say('refuses', { state: undefined })).toBe('new');
  });
});

it('the matrix names every cell once and has its reference', () => {
  const names = [...CELLS, ...PHONES].map((c) => c.cell);
  expect(new Set(names).size).toBe(names.length);
  expect(CELLS.find((c) => c.cell === REFERENCE)?.state).toBe('works');
  for (const c of [...CELLS, ...PHONES]) if (c.state === 'works') expect(c.adapter, c.cell).toBeDefined();
  expect(UNTESTED.length).toBeGreaterThan(0);
});
