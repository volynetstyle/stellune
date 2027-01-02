// The file of the days around now (src/astro/nearWay.ts) against NASA's states as the archive keeps them, between its nodes as
// well: that is where rounding shows.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { NODE, Orbit, readOrbit, type OrbitPiece } from '../src/astro/orbit.ts';
import { packNear, readNear } from '../src/astro/nearWay.ts';
import { farthestApart, nearOf, TOLERANCE_KM } from '../tools/orbits/near.ts';
import { readOem } from '../tools/orbits/oem.ts';
import { projectPath } from './helpers.ts';

const burn = readOem(readFileSync(projectPath('tests/fixtures/iss-burn.oem'), 'utf8')).pieces;
const days = readOrbit(new Uint8Array(readFileSync(projectPath('tests/fixtures/iss.sorb'))).buffer);
const back = (bytes: Uint8Array) => readNear(new Uint8Array(bytes).buffer);
const span = (pieces: readonly OrbitPiece[]) => [pieces[0]!.from, pieces.at(-1)!.to] as const;
const rounded = (piece: OrbitPiece) => ({ ...piece, exact: false });

it.each([
  ['some quiet days', days],
  ['a burn', burn],
])('keeps %s within its tolerance, also between the nodes', (_, pieces) => {
  const { bytes, off } = nearOf(pieces, ...span(pieces)),
    read = back(bytes);
  expect(off).toBeLessThanOrEqual(TOLERANCE_KM);
  expect(farthestApart(pieces, new Orbit(read))).toBe(off);
  expect(read.length).toBe(pieces.length);
  read.forEach((piece, i) => {
    expect(Math.abs(piece.from - pieces[i]!.from)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(piece.to - pieces[i]!.to)).toBeLessThanOrEqual(0.001);
    expect(piece.published).toBe(pieces[i]!.published);
  });
});

it('finds what rounding does between two nodes that are close together, and keeps such a piece exact', () => {
  // After the cut-off: the next node comes 0.9 s later, and the one after it in its usual time.
  const quiet = days[0]!,
    orbit = new Orbit([quiet]),
    begin = quiet.nodes[2 * NODE]!,
    times = [begin, begin + 0.9, ...Array.from({ length: 6 }, (_, i) => begin + 240 * (i + 1))];
  const nodes = Float64Array.from(
    times.flatMap((t) => {
      const position: [number, number, number] = [0, 0, 0],
        velocity: [number, number, number] = [0, 0, 0];
      orbit.stateInto(t, position, velocity);
      return [t, ...position, ...velocity];
    }),
  );
  const piece = { from: begin, to: times.at(-1)!, published: quiet.published, nodes };
  const plain = farthestApart([piece], new Orbit(back(packNear([rounded(piece)]))));
  expect(plain).toBeGreaterThan(TOLERANCE_KM);
  expect(nearOf([piece], piece.from, piece.to).off).toBeLessThanOrEqual(TOLERANCE_KM);
  // To the last bit, if it is kept so.
  expect(farthestApart([piece], new Orbit(back(packNear([{ ...piece, exact: true }]))))).toBe(0);
});

it('has exact and rounded pieces side by side', () => {
  const mixed = burn.map((piece, i) => ({ ...piece, exact: i === 1 })),
    read = back(packNear(mixed));
  expect(read[1]!.nodes).toEqual(burn[1]!.nodes);
  expect(read.map((p) => p.nodes.length)).toEqual(burn.map((p) => p.nodes.length));
});

it('says so if nothing is known of the days', () => {
  const [, to] = span(days);
  expect(() => nearOf(days, to + 1000, to + 2000)).toThrow(/Nothing is known/);
});
