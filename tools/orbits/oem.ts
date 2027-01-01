// The trajectory of the space station as NASA publishes it (Johnson Space Center, TOPO): an Orbit Ephemeris Message of
// CCSDS 502.0-B, which has its state every four minutes for fifteen days to come. Engine burns that are planned are in it.
//
// A file is taken whole or not at all: one that is cut short, is of another object, time or frame, or has a state that no
// orbit could have beside the next one is refused. One break is allowed. Some files begin with the way as it was known before,
// and go over to a new measurement within their first hours, by up to 77 km at once. They are taken from that state on.
import { clipPiece, NODE, STENCIL, type OrbitPiece } from '../../src/astro/orbit.ts';
import { instant } from '../../src/astro/time.ts';

export const ISS = { name: 'ISS', norad: 25544, cospar: '1998-067-A' } as const;

export interface Publication {
  /** UTC, as the file says it. */
  readonly created: string;
  /** What it holds for, cut where an engine is lit or cut off. */
  readonly pieces: readonly OrbitPiece[];
}

const EXPECTED: Readonly<Record<string, string>> = {
  CCSDS_OEM_VERS: '2.0',
  OBJECT_ID: ISS.cospar,
  CENTER_NAME: 'Earth',
  REF_FRAME: 'EME2000',
  TIME_SYSTEM: 'UTC',
};
/** Seconds between nodes, whose times are rounded to a millisecond: never longer in flight, and so long while an engine burns. */
const STEP = 240.01,
  BURN = 2.01;
/** GM of the Earth, km³/s². */
const GM = 398600.4418;
/** How far a node may be from where the one before sends it, km. What the check leaves out, the flattening of the Earth and the
 *  higher terms of the step, makes 61 m at most in the 768 files of 2021 to 2026. */
const SLIP = 0.1;

const refuse = (why: string): never => {
  throw new RangeError(`OEM: ${why}`);
};

/** TT seconds past J2000 of a UTC epoch, which has no more than milliseconds. */
function seconds(epoch: string | undefined) {
  if (!epoch || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?$/.test(epoch)) return refuse(`no time: ${epoch}`);
  return instant(Date.parse(`${epoch}Z`)).ttSec;
}

export function readOem(text: string): Publication {
  const fields = new Map<string, string>(),
    words: number[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    if (!line || line.startsWith('COMMENT') || line === 'META_STOP') continue;
    if (line === 'META_START') {
      // Another one would begin a second segment.
      if (fields.has('OBJECT_ID')) refuse('more than one segment');
      continue;
    }
    const field = /^([A-Z_]+)\s*=\s*(.*)$/.exec(line);
    if (field) {
      // NASA has written it both ways.
      fields.set(field[1]!.replace('USEABLE', 'USABLE'), field[2]!);
      continue;
    }
    const [epoch, ...state] = line.split(/\s+/);
    const numbers = state.map(Number);
    if (numbers.length !== NODE - 1 || !numbers.every(Number.isFinite)) refuse(`not a state: ${line}`);
    words.push(seconds(epoch), ...numbers);
  }
  for (const [name, value] of Object.entries(EXPECTED))
    if (fields.get(name) !== value) refuse(`${name} = ${fields.get(name)}, not ${value}`);

  const nodes = Float64Array.from(words),
    count = nodes.length / NODE,
    time = (i: number) => nodes[i * NODE]!;
  if (count < STENCIL) refuse('no states');
  if (time(0) !== seconds(fields.get('START_TIME')) || time(count - 1) !== seconds(fields.get('STOP_TIME')))
    refuse('the states do not go from START_TIME to STOP_TIME');
  const created = fields.get('CREATION_DATE')!,
    published = seconds(created);
  /** Where a new measurement begins. */
  let start = 0;
  for (let i = 1; i < count; i++) {
    const step = time(i) - time(i - 1);
    if (!(step > 0 && step < STEP)) refuse(`${step} s between states ${i - 1} and ${i}`);
    const slip = slipOf(nodes, i);
    if (slip < SLIP) continue;
    // A state ahead of the time of writing is no measurement, and a digit gone wrong breaks the way twice.
    if (start || !(time(i) < published))
      refuse(`state ${i} is ${slip.toFixed(3)} km from where the one before sends it`);
    start = i;
  }

  const from = seconds(fields.get('USABLE_START_TIME') ?? fields.get('START_TIME')),
    to = seconds(fields.get('USABLE_STOP_TIME') ?? fields.get('STOP_TIME'));
  const pieces: OrbitPiece[] = [];
  const burns = (i: number) => time(i) - time(i - 1) < BURN;
  for (let first = start, i = start + 1; i < count; i++) {
    if (i + 1 < count && burns(i + 1) === burns(i)) continue;
    // With fewer nodes in flight the polynomial errs by metres: that minutes-long stretch stays unknown.
    if (burns(i) || i - first + 1 >= STENCIL) {
      const piece = clipPiece(
        { from: time(first), to: time(i), published, nodes: nodes.slice(first * NODE, (i + 1) * NODE) },
        from,
        to,
      );
      if (piece) pieces.push(piece);
    }
    first = i;
  }
  if (!pieces.length) refuse('nothing that can be used');
  return { created, pieces };
}

/** How far node i is from where the state before would bring it, km: Δr = h (v₀ + v₁) / 2 − h² (a₁ − a₀) / 12. */
function slipOf(nodes: Float64Array, i: number) {
  const a = (i - 1) * NODE,
    b = i * NODE,
    h = nodes[b]! - nodes[a]!;
  const pull = (o: number) => -GM / Math.hypot(nodes[o + 1]!, nodes[o + 2]!, nodes[o + 3]!) ** 3;
  const pa = pull(a),
    pb = pull(b);
  return Math.hypot(
    ...[1, 2, 3].map(
      (k) =>
        nodes[b + k]! -
        nodes[a + k]! -
        (h / 2) * (nodes[a + k + 3]! + nodes[b + k + 3]!) +
        ((h * h) / 12) * (pb * nodes[b + k]! - pa * nodes[a + k]!),
    ),
  );
}
