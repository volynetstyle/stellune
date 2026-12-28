import { describe, expect, it } from 'vitest';
import { pack, unpack } from '../src/app/state/compact.ts';

const SWITCHES = 'terrain=1&milkyway=1&refraction=1&glare=1&mesopic=0&chromatic=1&eye=0&labels=1';
const HOME = 'az=180&el=20&fov=70&lat=50.4501&lon=30.5234&h=179&aod=0.08&ozone=320';
const query = (text: string) => new URLSearchParams(text);
const sorted = (q: URLSearchParams) => [...q].sort(([a], [b]) => (a < b ? -1 : 1));
/** The code of a scene, which must stand for the same scene. */
function code(text: string) {
  const short = pack(query(text));
  expect(sorted(unpack(query(short.toString()))), text).toEqual(sorted(query(text)));
  return short.get('s');
}

it('keeps every parameter to its last digit', () => {
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const between = (a: number, b: number, digits: number) => String(Number((a + (b - a) * next()).toFixed(digits)));
  const some = (chance: number, text: () => string) => (next() < chance ? text() : '');
  for (let i = 0; i < 3000; i++) {
    const fov = Number((10 ** (-9 + 11.2 * next())).toPrecision(6)),
      digits = Math.max(2, Math.ceil(4 - Math.log10(fov))),
      ms = Date.UTC(1900, 0) + Math.floor((Date.UTC(2100, 0) - Date.UTC(1900, 0)) * next()),
      unit = [1, 1000, 60_000][i % 3]!;
    const text =
      some(0.8, () => `t=${new Date(ms - (ms % unit)).toISOString()}&`) +
      `rate=${['1', '0', '-3600', '86400', '0.5'][i % 5]}&az=${between(0, 360, digits)}&el=${between(-90, 90, digits)}` +
      `&fov=${fov}&lat=${between(-90, 90, i % 7)}&lon=${between(-180, 180, i % 7)}&h=${between(-430, 8850, i % 3)}` +
      `&aod=${next() < 0.5 ? '0.08' : 0.3 * next()}&ozone=${between(200, 450, i % 2)}` +
      some(0.5, () => `&p=${850 + 200 * next()}`) +
      some(0.5, () => `&temp=${between(200, 330, 2)}`) +
      some(0.3, () => '&land=grandbarachois') +
      some(0.3, () => '&real=1') +
      '&' +
      SWITCHES.replace(/\d/g, () => (next() < 0.5 ? '0' : '1'));
    expect(code(text), text).toMatch(/^[A-U][\w-]+$/);
  }
});

it('is short', () => {
  expect(code(`t=2026-12-28T18:29:43.512Z&rate=1&${HOME}&${SWITCHES}`)!.length).toBeLessThanOrEqual(36);
  expect(code(`rate=1&${HOME}&${SWITCHES}`)![0]).toBe('U');
});

// Links are out there: these codes must be read the same way for good.
it('reads the links that were made', () => {
  const scene = unpack(query('s=JJo5LQAAARLWhygoogFKadDvQAAAiFFazGcrjX9KVBFjfo'));
  expect(Object.fromEntries(scene)).toEqual({
    t: '1999-08-11T10:30:00.000Z',
    ...{ rate: '0', az: '123.4567', el: '-3.25', fov: '0.5', lat: '-33.86', lon: '-151.2', h: '0' },
    ...{ aod: '0.2', ozone: '290.5', p: '1002.7', temp: '281.4', land: 'field' },
    ...{ terrain: '1', milkyway: '1', refraction: '1', glare: '1' },
    ...{ mesopic: '1', chromatic: '1', eye: '0', labels: '1' },
  });
  expect(unpack(query('s=Mma_Bu-wBaAKAjIeytUEqFIAFmB6g')).toString()).toBe(
    query(`t=2026-12-28T18:29:43.512Z&rate=1&${HOME}&${SWITCHES}`).toString(),
  );
});

describe('what the format cannot hold', () => {
  it.each([
    ['a time before 1900', `t=1899-12-31T23:59:59.000Z&rate=1&${HOME}&${SWITCHES}`],
    ['a time after 2099', `t=2100-01-01T00:00:00.000Z&rate=1&${HOME}&${SWITCHES}`],
    ['a missing parameter', `rate=1&${SWITCHES}`],
    ['another word', `rate=fast&${HOME}&${SWITCHES}`],
  ])('leaves the link long: %s', (_, text) => {
    expect(pack(query(text)).toString()).toBe(query(text).toString());
  });
  it('stays beside the code', () => {
    const short = pack(query(`rate=1&psf=0.4&${HOME}&scotopic=0.28%2C0.3&${SWITCHES}`));
    expect([...short.keys()]).toEqual(['s', 'psf', 'scotopic']);
    expect(code(`rate=1&psf=0.4&${HOME}&${SWITCHES}`)).toBe(short.get('s'));
  });
});

it('prefers what is written beside the code', () => {
  const short = pack(query(`rate=1&${HOME}&${SWITCHES}`));
  short.set('fov', '5');
  expect(unpack(short).get('fov')).toBe('5');
  expect(unpack(short).get('lat')).toBe('50.4501');
});

it('opens nothing from a damaged code, and leaves a long link alone', () => {
  const whole = code(`t=2026-12-28T18:29:43.512Z&rate=1&${HOME}&${SWITCHES}`)!;
  for (let n = 0; n < whole.length; n++)
    expect([...unpack(query('s=' + whole.slice(0, n)))], whole.slice(0, n)).toEqual([]);
  for (const other of [whole + 'A', 'V' + whole.slice(1), whole.slice(0, -1) + '.', '%F0%9F%8C%99'])
    expect([...unpack(query('s=' + other))], other).toEqual([]);
  const long = query('t=2026-12-12T14:50:00Z&look=moon&fov=2');
  expect(unpack(long)).toBe(long);
});
