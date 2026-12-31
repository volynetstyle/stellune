// What is measured of a visit to the planetarium, as the page sends it (src/app/runtime/measure.ts) and as the server keeps it
// (functions/t.ts). There is neither a place nor a time of the sky in it, no address of a scene, and nothing that would tell
// one reader from another or two visits of one from those of two.
//
// Workers Analytics Engine knows columns by their number alone. New ones go to the end, and none is ever used again for
// something else: tools/visits.mts reads three months of them.

/** Words, in the order of blob1, blob2, … Those of SERVER_WORDS follow. */
export const WORDS = [
  'kind', // visit, or loss: the graphics processor stopped
  'outcome', // of a visit: ready, left before the sky was ready, or failed; of a loss: its reason
  'detail', // what failed, or the work that the processor had not finished
  'release',
  'vendor',
  'architecture',
  'textures', // bc, astc or none
  'pointer', // coarse on a touch screen
  'network', // as the browser judges it: 4g, 3g, …
  'installed', // whether the service worker had the page
] as const;
export const SERVER_WORDS = ['browser', 'system', 'country', 'colo'] as const;

/** Numbers, in the order of double1, double2, … and the most that each can be. */
export const NUMBERS = {
  /** How many visits this one stands for. */
  weight: 1000,
  /** From the start of the page to its first complete sky, ms. 0 without one. Of a loss: from that sky to the loss. */
  ready: 600_000,
  /** The page in view, s. */
  seen: 86_400,
  /** The time between two pictures in motion, ms: the median and the slowest twentieth. 0 without enough of them. */
  median: 1000,
  slow: 1000,
  /** Pictures in motion that this is of. */
  moved: 1e6,
  /** Canvas, millions of pixels. */
  pixels: 100,
  /** Pixels of the device to one of the page. */
  ratio: 10,
  /** The first byte of the page, ms. */
  answered: 600_000,
} as const;

export type Visit = Partial<Record<(typeof WORDS)[number], string> & Record<keyof typeof NUMBERS, number>>;

/** Longest word that is kept. */
export const LONGEST = 120;

/** The columns of what a page has sent, or nothing if it is no such thing. Anyone can send anything here. */
export function columns(sent: unknown): { blobs: string[]; doubles: number[] } | undefined {
  if (typeof sent !== 'object' || sent === null) return;
  const visit = sent as Record<string, unknown>;
  if (visit.kind !== 'visit' && visit.kind !== 'loss') return;
  const blobs = WORDS.map((name) => {
    const word = visit[name];
    return typeof word === 'string' ? word.replace(/[^\x20-\x7e]/g, '').slice(0, LONGEST) : '';
  });
  const doubles = Object.entries(NUMBERS).map(([name, most]) => {
    const x = visit[name];
    return typeof x === 'number' && x > 0 ? Math.min(x, most) : 0;
  });
  if (doubles[0]! < 1) return;
  return { blobs, doubles };
}

/** A browser and a system by name and main version, of all that the header says. */
export function agent(header: string): [browser: string, system: string] {
  const version = (name: RegExp) => name.exec(header)?.[1];
  const browsers: [string, RegExp][] = [
    ['Edge', /Edg(?:A|iOS)?\/(\d+)/],
    ['Opera', /OPR\/(\d+)/],
    ['Samsung', /SamsungBrowser\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /Version\/(\d+).*Safari/],
  ];
  const [name, found] = browsers.find(([, pattern]) => pattern.test(header)) ?? ['other'];
  const system = /Android/.test(header)
    ? 'Android'
    : /iPhone|iPad/.test(header)
      ? 'iOS'
      : /Windows/.test(header)
        ? 'Windows'
        : /Mac OS X/.test(header)
          ? 'macOS'
          : /CrOS/.test(header)
            ? 'ChromeOS'
            : /Linux/.test(header)
              ? 'Linux'
              : 'other';
  return [found ? `${name} ${version(found)}` : name, system];
}
