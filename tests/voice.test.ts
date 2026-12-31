// The remarks on the object card (src/app/objects/voice.ts): where one may stand, and what it never hides.
import { describe, expect, it } from 'vitest';
import type { State } from '../src/app/objects/sight.ts';
import { caption, guidance, lines, LONGEST, phaseOf, type Observation } from '../src/app/objects/voice.ts';

const PLAIN = 'Plain words',
  PLACE = 'Southwest, halfway up';
const seen = (name: string, state: State = 'bright', more: Partial<Observation> = {}): Observation => ({
  verdict: { state, words: PLAIN, why: 'The reason.' },
  name,
  body: (['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn'] as const).find(
    (body) => body === name.toLowerCase(),
  ),
  place: PLACE,
  where: 'in the southwest',
  low: false,
  rising: false,
  time: 'evening',
  illuminated: 0.7,
  waxing: true,
  alone: true,
  ...more,
});
const STATES: State[] = [
  'below',
  'near the Sun',
  'daylight',
  'twilight',
  'moonlight',
  'lens',
  'dark',
  'difficult',
  'visible',
  'new',
  'shadow',
  'unknown',
];
const NAMES = ['Moon', 'Venus', 'Jupiter', 'Mars', 'Saturn', 'Mercury', 'Sirius', 'Polaris', 'Deneb'];
/** Every sky that has remarks. */
const REMARKED: Observation[] = [
  ...NAMES.flatMap((name) => [true, false].map((alone) => seen(name, 'bright', { alone }))),
  ...['Canopus', 'Arcturus', 'Vega', 'Betelgeuse', 'Antares'].map((name) => seen(name)),
  ...[0.2, 0.5, 0.92, 1].map((illuminated) => seen('Moon', 'bright', { illuminated })),
  ...(['pale', 'thin'] as const).flatMap((state) =>
    (['evening', 'morning', undefined] as const).map((time) => seen('Moon', state, { time })),
  ),
  seen('Venus', 'bright', { time: 'morning' }),
  seen('Venus', 'bright', { time: undefined }),
  seen('Sun', 'sun'),
  seen('Sun', 'eclipse'),
  seen('Sun', 'sun', { low: true, rising: true }),
  seen('Sun', 'sun', { low: true, rising: false }),
];
const draws = (o: Observation, count = 400) => Array.from({ length: count }, (_, draw) => caption(o, draw));

describe('the voice of the card', () => {
  it('makes no remark where the words change what one does', () => {
    for (const name of NAMES)
      for (const state of STATES)
        for (const said of draws(seen(name, state), 30))
          expect(said).toEqual({ above: PLACE, below: PLAIN, why: 'The reason.' });
  });

  it('makes none of what is low, where the direction and a clear view matter', () => {
    for (const name of NAMES)
      for (const state of ['bright', 'pale', 'thin'] as const)
        expect(caption(seen(name, state, { low: true }), 3)).toEqual({
          above: PLACE,
          below: PLAIN,
          why: 'The reason.',
        });
  });

  it('gives as much of a direction as is of use', () => {
    expect(guidance(seen('Moon'))).toBe('none');
    expect(guidance(seen('Moon', 'pale'))).toBe('spoken');
    expect(guidance(seen('Jupiter'))).toBe('spoken');
    expect(guidance(seen('Sirius'))).toBe('exact');
    // Another bright light beside it, and "the bright one" says nothing.
    expect(guidance(seen('Jupiter', 'bright', { alone: false }))).toBe('exact');
    for (const name of ['Sirius', 'Saturn', 'Deneb'])
      for (const { above } of draws(seen(name), 30)) expect(above).toBe(PLACE);
    for (const name of ['Jupiter', 'Venus', 'Mars'])
      for (const { above } of draws(seen(name), 30)) expect(above).toContain('in the southwest');
    // Pale or thin, one of the two says where, and the other may talk.
    for (const state of ['pale', 'thin'] as const)
      for (const { below } of draws(seen('Moon', state), 30)) expect(below).toContain('in the southwest');
  });

  it('keeps in the explanation what a remark took the place of', () => {
    for (const o of REMARKED)
      for (const { above, below, why } of draws(o, 60)) {
        expect(above === PLACE || why.includes(PLACE)).toBe(true);
        expect(below === PLAIN || why.includes(PLAIN)).toBe(true);
        expect(why).toContain('The reason.');
      }
  });

  it('has one warning about the Sun, in the same words every time', () => {
    for (const state of ['sun', 'eclipse'] as const)
      for (const low of [true, false])
        for (const { below } of draws(seen('Sun', state, { low }), 60)) expect(below).toBe(PLAIN);
  });

  it('names the phases of the Moon as they are', () => {
    const said = (illuminated: number, more: Partial<Observation> = {}) =>
      draws(seen('Moon', 'bright', { illuminated, ...more })).map(({ above }) => above);
    expect(said(0.2)).toContain('A slice of the Moon');
    for (const lit of [0.25, 0.35, 0.39, 0.6]) expect(said(lit)).not.toContain('A slice of the Moon');
    expect(said(0.5).some((line) => line.startsWith('Half'))).toBe(true);
    for (const lit of [0.44, 0.56]) expect(said(lit).some((line) => line.startsWith('Half'))).toBe(false);
    expect(said(0.95).some((line) => line.startsWith('Not quite full'))).toBe(true);
    // The same light, and past the full Moon.
    expect(said(0.95, { waxing: false }).some((line) => line.startsWith('Not quite full'))).toBe(false);
    expect(said(0.995)).toContain('All of it, for once');
  });

  it('says the same of the Moon for as long as its phase has the same name', () => {
    // The card compares the names alone (sameSeen in finder.ts).
    const words = new Map<string, string>();
    for (let lit = 0; lit <= 1.0001; lit += 0.001)
      for (const waxing of [true, false]) {
        const all = JSON.stringify(lines(seen('Moon', 'bright', { illuminated: lit, waxing }))),
          key = phaseOf(lit) + waxing;
        expect(words.get(key) ?? all).toBe(all);
        words.set(key, all);
      }
    expect(words.size).toBe(10);
  });

  it('names an evening or a morning only where it is one', () => {
    const said = (name: string, state: State, time: Observation['time']) =>
      draws(seen(name, state, { time })).flatMap(({ above, below }) => [above, below]);
    for (const [name, state] of [
      ['Moon', 'thin'],
      ['Venus', 'bright'],
    ] as const) {
      expect(said(name, state, 'evening').some((line) => line.includes('evening'))).toBe(true);
      expect(said(name, state, 'morning').some((line) => line.includes('morning'))).toBe(true);
      expect(said(name, state, undefined).some((line) => /evening|morning/.test(line))).toBe(false);
    }
  });

  it('has a turn for every line, and another one each time', () => {
    for (const o of REMARKED) {
      const { above, below } = lines(o),
        said = draws(o);
      if (above) expect(new Set(said.map((c) => c.above)).size).toBe(above.length);
      if (below) expect(new Set(said.map((c) => c.below)).size).toBe(below.length);
      for (let i = 1; i < said.length; i++) {
        const [a, b] = [said[i - 1]!, said[i]!];
        if (above && above.length > 1) expect(a.above).not.toBe(b.above);
        if (below && below.length > 1) expect(a.below).not.toBe(b.below);
      }
    }
  });

  it('says no word twice, and fits in a line of a phone', () => {
    for (const o of REMARKED)
      for (const where of ['in the southeast', 'beside the Moon', 'high overhead'])
        for (const { above, below } of draws({ ...o, where }, 200)) {
          expect(above).not.toMatch(/[{}]/);
          expect(below).not.toMatch(/[{}]/);
          expect(above.length, above).toBeLessThanOrEqual(LONGEST.above);
          expect(below.length, below).toBeLessThanOrEqual(LONGEST.below);
          const words = above.toLowerCase().match(/[a-z]{5,}/g) ?? [];
          for (const word of words) expect(below.toLowerCase(), above).not.toContain(word);
        }
  });
});

describe('a view too wide for what the eye sees', () => {
  it('says to zoom in, in plain words and with the place', () => {
    for (const name of ['Venus', 'Jupiter', 'Sirius'])
      for (const o of draws(seen(name, 'bright', { lost: true }), 20))
        expect(o).toEqual({
          above: PLACE,
          below: PLAIN + ' · zoom in',
          why: 'The reason. This wide view is too small to show it: zoom in to see it here.',
        });
  });
});
