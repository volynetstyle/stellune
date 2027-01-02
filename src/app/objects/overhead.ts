// The space station in the sky. It is there whether anybody looks for it or not: that follows from the time, the place and what
// NASA has published, and from nothing that a reader did before (spec/architecture.md, "The sky has no memory"). To choose it
// adds its card, its path and its passes (station.ts), and changes nothing here.
//
// Its way for the days around now comes with the site, after the sky is there. That of any other time since 2021 is read from the
// archive once the time shown has stood a moment. It costs nothing while it is under the horizon, nine tenths of the time and
// more: it is worked out beforehand between which times it is up. Until that is known it is placed in every frame, so a search
// that is late, or fails, costs some microseconds and never the station.
import type { Site } from '../../astro/earth.ts';
import type { Ephemeris } from '../../astro/ephemeris.ts';
import type { Orbit } from '../../astro/orbit.ts';
import { timesAbove } from '../../astro/passes.ts';
import { instant } from '../../astro/time.ts';
import { DEG } from '../../astro/vec.ts';
import { readNearWay } from '../../services/near.ts';
import { readWay } from '../../services/orbits.ts';

const HOUR = 3_600_000,
  DAY = 24 * HOUR;
/** What the file of the site can hold at the most, ms before and after now. */
const BEFORE = DAY,
  AFTER = 3 * DAY;
/** What the archive can hold: NASA publishes for fifteen days. Nobody is asked for other times. */
const SINCE = Date.UTC(2021, 0, 1),
  FORECAST = 16 * DAY;
/** The times are looked for through so much at once. */
const STRETCH = 4 * HOUR;
/** So long the time shown has to stay in one stretch, ms of the page, before anything is fetched or looked for: a hand may be
 *  turning it. */
const SETTLE = 300;
/** A page that stays open asks again. */
const FRESH = 6 * HOUR;
/** What failed is tried again so much later: the file of the site three times until the next FRESH, and all else each time. */
const RETRY = [HOUR / 60, HOUR / 15, HOUR / 4],
  REST = HOUR / 60;
const EARTH_M = 6_371_000;

/** The airless elevation from which on it may be seen: the air lifts it over the horizon, and that lies lower for who stands high. */
const lowest = ({ height }: Site) => -DEG - Math.acos(EARTH_M / (EARTH_M + Math.max(0, height)));

/** When it is up, UTC ms. */
type Window = readonly [from: number, to: number];

/** What has come for some time, UTC ms. Without an orbit it is the answer that nothing is known of it. */
interface Known {
  readonly from: number;
  readonly to: number;
  readonly orbit?: Orbit;
  /** The times it is up, by stretch since 1970, as far as they were looked for. */
  readonly stretches: Map<number, readonly Window[]>;
}
const holds = (known: Known | undefined, utcMs: number) => !!known && utcMs >= known.from && utcMs < known.to;

const tt = (utcMs: number) => instant(utcMs).ttSec;
/** From when to when an orbit is known, UTC ms. TT − UTC is the same through it: no leap second has come since 2017. */
function reach({ pieces }: Orbit) {
  const first = pieces[0]!.from,
    offset = tt(SINCE) - SINCE / 1000;
  return { from: (first - offset) * 1000, to: (pieces.at(-1)!.to - offset) * 1000 };
}

/** Lets the page go on before some work, until it has nothing else to do. */
const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 2000 });
    else setTimeout(resolve, 50);
  });

export class Overhead {
  /** From `from` to `to` the last answer stays: its way, or nothing. */
  private from = 0;
  private to = 0;
  private here?: Orbit;
  /** The place it is for. */
  private site?: Site;
  private dut1 = 0;
  /** The stretch that the time shown is in, and since when, by the clock of the page. */
  private stretch = NaN;
  private since = 0;

  private begun = false;
  /** Of the site, for the days around now: where it holds, no other is taken. */
  private near?: Known;
  private fetching = false;
  /** How often it has failed to come since it was last due. */
  private failures = 0;
  /** Of the archive, for the time shown. */
  private far?: Known;
  /** The stretch that the archive was asked for last, until its answer is used. */
  private asked?: number;
  /** The archive may have another by now. */
  private old = false;

  private wanted?: { readonly known: Known; readonly key: number };
  private searching = false;

  constructor(
    private readonly ephemeris: Ephemeris,
    private readonly readSite: () => Promise<Orbit> = readNearWay,
    private readonly readArchive: (from: number, to: number) => Promise<Orbit | undefined> = readWay,
  ) {}

  /** The sky is there: from now on there is time for it. */
  begin() {
    if (this.begun) return;
    this.begun = true;
    setInterval(() => {
      // What is there is kept until the new one has come.
      this.failures = 0;
      this.old = true;
      if (this.near) void this.fetch();
      this.undecided();
    }, FRESH);
  }

  /** Its way while it may be seen from there, and nothing while it is known that it may not. */
  way(utcMs: number, site: Site, dut1: number): Orbit | undefined {
    if (utcMs >= this.from && utcMs < this.to && site === this.site && dut1 === this.dut1) return this.here;
    return this.begun ? this.turn(utcMs, site, dut1) : undefined;
  }

  /** Its way at any height, as far as it has come. */
  at(utcMs: number): Orbit | undefined {
    return (holds(this.near, utcMs) ? this.near : holds(this.far, utcMs) ? this.far : undefined)?.orbit;
  }

  /** The way that came with the site, if it is known all the time from one to another. */
  covering(from: number, to: number): Orbit | undefined {
    return holds(this.near, from) && holds(this.near, to) ? this.near!.orbit : undefined;
  }

  private hold(from: number, to: number, here?: Orbit) {
    this.from = from;
    this.to = to;
    return (this.here = here);
  }
  private undecided(here?: Orbit) {
    return this.hold(0, 0, here);
  }
  /** Whether the time shown has stayed in this stretch for a moment. */
  private stands(key: number) {
    const now = performance.now();
    if (key !== this.stretch) {
      this.stretch = key;
      this.since = now;
    }
    return now - this.since >= SETTLE;
  }

  /** What holds at a time, and how long. */
  private turn(utcMs: number, site: Site, dut1: number): Orbit | undefined {
    const { near, far } = this;
    if (site !== this.site || dut1 !== this.dut1) {
      this.site = site;
      this.dut1 = dut1;
      near?.stretches.clear();
      far?.stretches.clear();
    }
    const key = Math.floor(utcMs / STRETCH),
      stands = this.stands(key),
      begins = key * STRETCH,
      ends = begins + STRETCH;
    const now = Date.now();
    // The days around now are for the site to tell, and the archive is asked if it cannot. After a failure its time comes by itself.
    const awaited = !near && !this.failures && utcMs >= now - BEFORE && utcMs < now + AFTER;
    if (awaited) void this.fetch();

    const known = holds(near, utcMs) ? near : holds(far, utcMs) ? far : undefined;
    if (!known) {
      if (awaited) return this.hold(now - BEFORE, now + AFTER);
      if (utcMs < SINCE) return this.hold(-Infinity, SINCE);
      if (utcMs >= now + FORECAST) return this.hold(now + FORECAST, Infinity);
      if (!stands) return this.undecided();
      void this.more(key);
      return this.hold(begins, ends);
    }
    let least = known.from,
      most = known.to;
    if (known === far) {
      // What comes next is there before it is needed.
      if (this.old || far.to < ends + STRETCH) {
        if (stands) void this.more(key);
      } else this.asked = undefined;
      // Where both hold, the answer is that of the site, from whichever side the time has come.
      if (near && utcMs < near.from) most = Math.min(most, near.from);
      if (near && utcMs >= near.to) least = Math.max(least, near.to);
    }
    const { orbit, stretches } = known;
    if (!orbit) return this.hold(Math.max(least, begins), Math.min(most, ends));
    const windows = stretches.get(key);
    if (!windows) {
      if (stands) this.look(known, key);
      return this.undecided(orbit);
    }
    // So that it is not placed for nothing where one stretch goes over into the next.
    if (ends < most && !stretches.has(key + 1)) this.look(known, key + 1);
    const clip = (from: number, to: number, here?: Orbit) =>
      this.hold(Math.max(least, from), Math.min(most, to), here);
    let quiet = begins;
    for (const [from, to] of windows) {
      if (utcMs < from) return clip(quiet, from);
      if (utcMs < to) return clip(from, to, orbit);
      quiet = to;
    }
    return clip(quiet, ends);
  }

  /** The file of the site. */
  private async fetch() {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const orbit = await this.readSite();
      this.failures = 0;
      this.near = { ...reach(orbit), orbit, stretches: new Map() };
    } catch {
      const wait = RETRY[this.failures++];
      if (wait) setTimeout(() => void this.fetch(), wait);
    }
    this.fetching = false;
    this.undecided();
  }

  /** What the archive has for a stretch and the next one. */
  private async more(key: number) {
    if (this.asked === key) return;
    this.asked = key;
    const from = key * STRETCH,
      to = from + 2 * STRETCH;
    try {
      const orbit = await this.readArchive(tt(from), tt(to));
      // Another time is shown by now.
      if (this.asked !== key) return;
      const whole = orbit ? reach(orbit) : { from, to };
      this.far = { from: Math.min(from, whole.from), to: Math.max(to, whole.to), orbit, stretches: new Map() };
      this.old = false;
      this.again(key);
    } catch (error) {
      console.warn((error as Error).message);
      setTimeout(() => this.again(key), REST);
    }
  }
  private again(key: number) {
    if (this.asked !== key) return;
    this.asked = undefined;
    this.undecided();
  }

  /** Has the times of a stretch looked for. The last one that was asked for comes next, and one that is passed over for it is not
   *  lost: as long as nothing is known of the time shown, way() asks in every frame. */
  private look(known: Known, key: number) {
    this.wanted = { known, key };
    if (!this.searching) void this.search();
  }
  private async search() {
    this.searching = true;
    while (this.wanted) {
      const { known, key } = this.wanted,
        { site, dut1, ephemeris } = this,
        { orbit, stretches } = known,
        from = key * STRETCH,
        to = from + STRETCH;
      this.wanted = undefined;
      if (!orbit || !site || stretches.has(key)) continue;
      let windows: readonly Window[];
      try {
        // Light leaves the Sun minutes before.
        for (const t of [from - HOUR, to + HOUR]) await ephemeris.prepare(instant(t).tdbSec);
        await idle();
        // Another is wanted by now: a hand turns the time.
        const then = this.wanted as Overhead['wanted'];
        if (then && (then.known !== known || (then.key !== key && then.key !== key + 1))) continue;
        windows = timesAbove({ orbit, ephemeris, site, eop: { dut1 }, above: lowest(site) }, from, to);
      } catch (error) {
        // That is no answer. Until there is one it is placed as if it were up.
        console.warn((error as Error).message);
        const all = (windows = [[from, to]]);
        setTimeout(() => {
          if (stretches.get(key) !== all) return;
          stretches.delete(key);
          this.undecided();
        }, REST);
      }
      if (this.site === site && this.dut1 === dut1) stretches.set(key, windows);
    }
    this.searching = false;
  }
}
