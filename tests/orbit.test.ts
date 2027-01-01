// satellite.state: what is read from NASA's files, and what the polynomials make of it. Then how the files become one way:
// which publication holds when, and the weeks it is kept in.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tolerance } from '../spec/semantics.ts';
import { clipPiece, NODE, Orbit, packOrbit, readOrbit, type OrbitPiece } from '../src/astro/orbit.ts';
import { instant } from '../src/astro/time.ts';
import { norm, sub, type Vec3 } from '../src/astro/vec.ts';
import { merge, weeksOf } from '../tools/orbits/archive.ts';
import { readOem } from '../tools/orbits/oem.ts';
import { projectPath } from './helpers.ts';

const TEXT = readFileSync(projectPath('tests/fixtures/iss-burn.oem'), 'utf8');
const tt = (utc: string) => instant(Date.parse(utc)).ttSec;
const IGNITION = tt('2026-07-01T21:04:00Z'),
  CUTOFF = tt('2026-07-01T21:13:10.261Z');

const stateOf = (orbit: Orbit, t: number) => {
  const position: Vec3 = [0, 0, 0],
    velocity: Vec3 = [0, 0, 0];
  const piece = orbit.stateInto(t, position, velocity);
  return piece && { position, velocity, piece };
};
const nodeOf = ({ nodes }: OrbitPiece, i: number) => ({
  t: nodes[i * NODE]!,
  position: [...nodes.subarray(i * NODE + 1, i * NODE + 4)] as Vec3,
  velocity: [...nodes.subarray(i * NODE + 4, i * NODE + 7)] as Vec3,
});
const count = ({ nodes }: OrbitPiece) => nodes.length / NODE;

describe('a file of NASA', () => {
  const { created, pieces } = readOem(TEXT);

  it('is cut where the engine is lit and where it is cut off', () => {
    expect(created).toBe('2026-06-24T15:33:08.938');
    expect(pieces.map(({ from, to }) => [from, to])).toEqual([
      [tt('2026-07-01T19:06:30Z'), IGNITION],
      [IGNITION, CUTOFF],
      [CUTOFF, tt('2026-07-01T23:13:10.261Z')],
    ]);
    for (const { published } of pieces) expect(published).toBe(tt(`${created}Z`));
  });

  it('is refused if it is not whole, not of this station, time or frame, or has a state that does not belong', () => {
    const lines = TEXT.trimEnd().split('\n'),
      coast = lines.findIndex((l) => l.startsWith('2026-07-01T20:02:30.000'));
    const changed = (from: RegExp, to: string) => TEXT.replace(from, to);
    const node = lines[coast]!.split(' ');
    const slipped = (word: number, by: number) =>
      TEXT.replace(lines[coast]!, node.map((v, i) => (i === word ? String(Number(v) + by) : v)).join(' '));
    const cases: readonly (readonly [string, RegExp])[] = [
      [lines.slice(0, -1).join('\n'), /START_TIME to STOP_TIME/],
      [lines.slice(0, -1).join('\n') + '\n' + lines.at(-1)!.slice(0, 60), /not a state/],
      [changed(/1998-067-A/, '1998-067-B'), /OBJECT_ID/],
      [changed(/EME2000/, 'TEME'), /REF_FRAME/],
      [changed(/= UTC/, '= GPS'), /TIME_SYSTEM/],
      [changed(/OEM_VERS = 2\.0/, 'OEM_VERS = 3.0'), /CCSDS_OEM_VERS/],
      [TEXT + TEXT, /more than one segment/],
      [lines.filter((_, i) => i !== coast).join('\n'), /480(\.\d+)? s between/],
      [TEXT.replace(lines[coast]!, `${lines[coast + 1]!}\n${lines[coast]!}`), /between states/],
      // By 200 m, and by 1 m/s.
      [slipped(2, 0.2), /from where the one before/],
      [slipped(5, 0.001), /from where the one before/],
    ];
    for (const [text, why] of cases) expect(() => readOem(text)).toThrow(why);
  });

  it('is taken from where a new measurement begins, if that was before it was written', () => {
    // All states until one of them 10 km away, as the way by an older measurement would be.
    const from = '2026-07-01T20:02:30.000';
    const away = TEXT.replace(/^(2026-07-01T\S+) (\S+)/gm, (line, epoch: string, x: string) =>
      epoch < from ? `${epoch} ${Number(x) + 10}` : line,
    );
    expect(() => readOem(away)).toThrow(/from where the one before/);
    const written = away.replace(/^(CREATION_DATE\s*= ).*$/m, '$12026-07-01T20:30:00.000');
    expect(readOem(written).pieces[0]!.from).toBe(tt(`${from}Z`));
    // Two breaks are a state that has gone wrong.
    expect(() => readOem(written.replace(/^(2026-07-01T20:06:30\.000) (\S+)/m, '$1 5000'))).toThrow(
      /from where the one before/,
    );
  });

  it('leaves a flight unknown that has too few nodes for the polynomial', () => {
    // The first burn cut off one step before a second one would begin: two nodes, four minutes apart.
    const lines = TEXT.trimEnd().split('\n'),
      last = lines.findIndex((l) => l.startsWith('2026-07-01T21:17:10.261'));
    const text = lines
      .slice(0, last + 1)
      .join('\n')
      .replace(/^((?:USE?ABLE_)?STOP_TIME\s*= ).*$/gm, '$12026-07-01T21:17:10.261');
    expect(readOem(text).pieces.map(({ to }) => to)).toEqual([IGNITION, CUTOFF]);
  });
});

describe('satellite.state', () => {
  const { pieces } = readOem(TEXT),
    orbit = new Orbit(pieces);

  it('has the nodes themselves, and goes through them without a step', () => {
    for (const piece of pieces)
      for (let i = 0; i < count(piece); i++) {
        const node = nodeOf(piece, i),
          at = stateOf(orbit, node.t)!;
        expect(norm(sub(at.position, node.position))).toBeLessThan(1e-9);
        expect(norm(sub(at.velocity, node.velocity))).toBeLessThan(1e-9);
      }
  });

  it(`is within ${tolerance('satellite.state')} m of nodes that it has not seen`, () => {
    // Every other node is taken away. The error goes as the eighth power of the step: with all of them it is 256 times less.
    // At the ends, where the nodes lie to one side, it is three times that of the middle; both are in here.
    let worst = 0;
    for (const piece of [pieces[0]!, pieces[2]!]) {
      const kept = Array.from({ length: count(piece) }, (_, i) => i).filter((i) => i % 2 === 0);
      const sparse = new Orbit([
        {
          ...piece,
          to: nodeOf(piece, kept.at(-1)!).t,
          nodes: Float64Array.from(kept.flatMap((i) => [...piece.nodes.subarray(i * NODE, (i + 1) * NODE)])),
        },
      ]);
      for (let i = 1; i < kept.at(-1)!; i += 2) {
        const { t, position } = nodeOf(piece, i);
        worst = Math.max(worst, 1000 * norm(sub(stateOf(sparse, t)!.position, position)));
      }
    }
    expect(worst / 256).toBeLessThan(tolerance('satellite.state'));
  });

  it('has the velocity at which the place changes, on both sides of a burn and in it', () => {
    for (const t of [IGNITION - 100, IGNITION + 275.3, CUTOFF + 100]) {
      const before = stateOf(orbit, t - 0.5)!,
        after = stateOf(orbit, t + 0.5)!,
        { velocity } = stateOf(orbit, t)!;
      // Over a second the third derivative of the place leaves 0.4 mm/s.
      for (let k = 0; k < 3; k++) expect(after.position[k]! - before.position[k]!).toBeCloseTo(velocity[k]!, 6);
    }
  });

  it('is not known before the first node, after the last, or between pieces that do not touch', () => {
    const apart = new Orbit([pieces[0]!, pieces[2]!]);
    for (const t of [pieces[0]!.from - 0.001, IGNITION + 1, pieces[2]!.to + 0.001])
      expect(stateOf(apart, t), String(t)).toBeUndefined();
    expect(stateOf(apart, IGNITION)!.piece.to).toBe(IGNITION);
    expect(() => new Orbit([pieces[0]!, pieces[0]!])).toThrow(RangeError);
    expect(() => new Orbit([{ ...pieces[0]!, to: IGNITION + 1 }])).toThrow(RangeError);
  });

  it('comes back from its file and from a part of it to the last bit', () => {
    const again = new Orbit(readOrbit(packOrbit(pieces)));
    const from = IGNITION - 1000,
      to = CUTOFF + 700;
    const part = new Orbit(readOrbit(packOrbit(pieces.flatMap((piece) => clipPiece(piece, from, to) ?? []))));
    expect(again.pieces).toEqual(orbit.pieces);
    for (let t = from; t <= to; t += 7.3)
      for (const other of [again, part]) {
        const a = stateOf(orbit, t)!,
          b = stateOf(other, t)!;
        expect([...b.position, ...b.velocity]).toEqual([...a.position, ...a.velocity]);
      }
    expect(stateOf(part, from - 0.001)).toBeUndefined();
    expect(() => readOrbit(new ArrayBuffer(64))).toThrow(RangeError);
  });
});

describe('the archive', () => {
  /** A flight in a straight line, with what was published at `published` beside it. */
  const made = (from: number, to: number, published: number) => {
    const nodes: number[] = [];
    for (let t = from; t <= to; t += 240) nodes.push(t, 7 * t, published, 0, 7, 0, 0);
    return { pieces: [{ from, to: nodes.at(-NODE)!, published, nodes: Float64Array.from(nodes) }] };
  };
  const holds = (orbit: Orbit, t: number) => stateOf(orbit, t)?.piece.published;

  it('has each time from the publication that began last before it', () => {
    const [a, b, c] = [made(0, 24000, 1), made(7200, 31200, 2), made(36000, 60000, 3)];
    // In whatever order they come.
    for (const all of [
      [a, b, c],
      [c, a, b],
    ]) {
      const orbit = new Orbit(merge(all));
      expect([0, 7199, 7200, 31200, 31201, 35999, 36000, 60000].map((t) => holds(orbit, t))).toEqual([
        1,
        1,
        2,
        2,
        undefined,
        undefined,
        3,
        3,
      ]);
    }
    // The same span again, corrected.
    expect(holds(new Orbit(merge([made(0, 24000, 5), made(0, 24000, 4)])), 100)).toBe(5);
  });

  it('is cut into weeks from Monday to Monday that lose nothing', () => {
    const from = tt('2026-12-28T12:00:00Z'),
      to = tt('2027-01-12T12:00:00Z');
    const weeks = weeksOf(from, to);
    expect(weeks.map(({ monday }) => monday)).toEqual(['2026-12-28', '2027-01-04', '2027-01-11']);
    weeks.slice(1).forEach((week, i) => expect(week.from).toBe(weeks[i]!.to));
    const { pieces } = made(from, to, 1),
      whole = new Orbit(pieces),
      cut = new Orbit(weeks.flatMap((week) => pieces.flatMap((piece) => clipPiece(piece, week.from, week.to) ?? [])));
    expect(cut.pieces).toHaveLength(3);
    for (const t of [from, weeks[1]!.from - 1, weeks[1]!.from, weeks[1]!.from + 1, to])
      expect(stateOf(cut, t)!.position).toEqual(stateOf(whole, t)!.position);
  });
});
