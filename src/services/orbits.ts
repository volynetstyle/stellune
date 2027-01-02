// The way of the space station as the branch data/orbits of this project keeps it on GitHub (spec/satellites.md): a manifest and a
// file for each week. Nothing is asked before the reader asks for the station, and not for what src/services/near.ts has brought, and GitHub learns neither the place nor the
// page, only which weeks are wanted.
import { verified, type Asset } from '../asset.ts';
import { Orbit, readOrbit, type OrbitManifest } from '../astro/orbit.ts';
import { ORBITS } from './services.ts';

/** NASA publishes some three times a week, and the branch is written once a day. */
const FRESH = 6 * 3_600_000,
  PATIENCE = 20_000;
/** The largest file that is taken for one, bytes: a week has 142 kB. */
const LARGEST = 1_000_000;

async function load(file: string, signal?: AbortSignal, _priority?: number, fresh = false): Promise<ArrayBuffer> {
  const late = AbortSignal.timeout(PATIENCE);
  const response = await fetch(ORBITS + file, {
    signal: signal ? AbortSignal.any([signal, late]) : late,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    priority: 'low',
    cache: fresh ? 'reload' : 'default',
  });
  if (!response.ok) throw new Error(`${file} unavailable (${response.status})`);
  return response.arrayBuffer();
}
const readWeek = verified(load);

type Week = OrbitManifest['chunks'][number];

/** Believes of a manifest only what one can be. */
export function readWeeks(json: unknown): readonly Week[] {
  const { frame, chunks } = Object(json) as Partial<OrbitManifest>;
  const weeks = (Array.isArray(chunks) ? (chunks as Week[]) : []).filter(
    (w) =>
      /^iss-[\w-]+\.sorb$/.test(w?.file) &&
      w.end > w.start &&
      w.bytes > 0 &&
      w.bytes <= LARGEST &&
      /^[\da-f]{64}$/.test(w.sha256),
  );
  if (frame !== 'EME2000' || !weeks.length) throw new Error('Not a manifest of orbits');
  return weeks.sort((a, b) => a.start - b.start);
}

let manifest: { at: number; weeks: Promise<readonly Week[]> } | undefined;
function readManifest() {
  const now = Date.now();
  if (!manifest || now - manifest.at > FRESH) {
    const weeks = load('manifest.json').then((bytes) => readWeeks(JSON.parse(new TextDecoder().decode(bytes))));
    const mine = (manifest = { at: now, weeks });
    weeks.catch(() => manifest === mine && (manifest = undefined));
  }
  return manifest.weeks;
}

/** The last weeks read, by name. */
const MOST = 6;
const weeks = new Map<string, Promise<ArrayBuffer>>();
function readOne({ file, bytes, sha256 }: Week) {
  let found = weeks.get(file);
  if (!found) {
    const asset: Asset = { id: file, bytes, sha256 };
    found = readWeek(asset);
    found.catch(() => weeks.delete(file));
  }
  // What is used again is the newest.
  weeks.delete(file);
  weeks.set(file, found);
  if (weeks.size > MOST) weeks.delete(weeks.keys().next().value!);
  return found;
}

/** The way between two times, TT seconds past J2000, as far as it is known; undefined if it is not known at all. */
export async function readWay(from: number, to: number): Promise<Orbit | undefined> {
  const part = async () => {
    const all = (await readManifest()).filter((w) => w.end > from && w.start < to);
    return all.length ? new Orbit((await Promise.all(all.map(readOne))).flatMap(readOrbit)) : undefined;
  };
  try {
    return await part();
  } catch {
    // The branch may have been written anew since the manifest was read: then the last weeks have other names.
    manifest = undefined;
    return part();
  }
}
