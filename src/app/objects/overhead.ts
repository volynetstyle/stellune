// The space station for a reader who has not asked for it. It is in the world whether anybody knows of it or not, and it costs
// nothing while it is under the horizon: nine tenths of the time and more. So its way for the days around now comes with the site,
// after the sky is there, and it is worked out beforehand between which times it is up. Outside them there is no station to place.
//
// Only the point belongs here. Its card, its path and the passes to come are for who has chosen it (station.ts).
import type { Site } from '../../astro/earth.ts';
import type { Ephemeris } from '../../astro/ephemeris.ts';
import type { Orbit } from '../../astro/orbit.ts';
import { passes } from '../../astro/passes.ts';
import { instant } from '../../astro/time.ts';
import { DEG } from '../../astro/vec.ts';
import { readNearWay } from '../../services/near.ts';

const HOUR = 3_600_000;
/** What a file can hold at the most: for other times none is fetched, ms before and after now. */
const BEFORE = 24 * HOUR,
  AFTER = 72 * HOUR;
/** The times are looked for through so much at once: some milliseconds of work. */
const STRETCH = 4 * HOUR;
/** A page that stays open asks again. */
const FRESH = 6 * HOUR;
/** What failed is tried again so much later: the file three times until the next FRESH, and a stretch each time. */
const RETRY = [HOUR / 60, HOUR / 15, HOUR / 4],
  REST = HOUR / 60;
const EARTH_M = 6_371_000;

/** The airless elevation from which on it may be seen: the air lifts it over the horizon, and that lies lower for who stands high. */
const lowest = ({ height }: Site) => -DEG - Math.acos(EARTH_M / (EARTH_M + Math.max(0, height)));

/** When it is up, UTC ms. */
type Window = readonly [from: number, to: number];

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

  private begun = false;
  private fetching = false;
  /** How often the file has failed to come since it was last due. */
  private failures = 0;
  private orbit?: Orbit;
  /** What it holds for, UTC ms. */
  private first = 0;
  private last = 0;
  /** The times it is up, by stretch since 1970, as far as they were looked for. */
  private readonly stretches = new Map<number, readonly Window[]>();
  private wanted?: number;
  private searching = false;

  constructor(
    private readonly ephemeris: Ephemeris,
    private readonly read: () => Promise<Orbit> = readNearWay,
  ) {}

  /** The sky is there: from now on there is time for it. */
  begin() {
    if (this.begun) return;
    this.begun = true;
    setInterval(() => {
      this.failures = 0;
      // Kept until the new one has come.
      if (this.orbit) void this.fetch();
      this.undecided();
    }, FRESH);
  }

  /** Its way while it may be seen from there, and nothing while it may not. */
  way(utcMs: number, site: Site, dut1: number): Orbit | undefined {
    if (utcMs >= this.from && utcMs < this.to && site === this.site && dut1 === this.dut1) return this.here;
    return this.begun ? this.turn(utcMs, site, dut1) : undefined;
  }

  /** Its way at any height, if it is known all the time from one to another. */
  covering(from: number, to: number): Orbit | undefined {
    return from >= this.first && to <= this.last ? this.orbit : undefined;
  }

  private hold(from: number, to: number, here?: Orbit) {
    this.from = from;
    this.to = to;
    return (this.here = here);
  }
  private undecided() {
    this.hold(0, 0);
  }

  /** What holds at a time, and how long. */
  private turn(utcMs: number, site: Site, dut1: number): Orbit | undefined {
    if (site !== this.site || dut1 !== this.dut1) {
      this.site = site;
      this.dut1 = dut1;
      this.stretches.clear();
    }
    const { orbit, first, last } = this;
    if (!orbit) {
      const now = Date.now();
      if (utcMs < now - BEFORE) return this.hold(-Infinity, now - BEFORE);
      if (utcMs > now + AFTER) return this.hold(now + AFTER, Infinity);
      // After a failure its time comes by itself.
      if (!this.failures) void this.fetch();
      return this.hold(-Infinity, Infinity);
    }
    // Nothing is made up for the time before and after what was published.
    if (utcMs < first) return this.hold(-Infinity, first);
    if (utcMs >= last) return this.hold(last, Infinity);
    const key = Math.floor(utcMs / STRETCH),
      windows = this.stretches.get(key);
    if (!windows) {
      this.look(key);
      this.undecided();
      return undefined;
    }
    // So that no pass is cut in two where one stretch goes over into the next.
    if ((key + 1) * STRETCH < last && !this.stretches.has(key + 1)) this.look(key + 1);
    let quiet = key * STRETCH;
    for (const [from, to] of windows) {
      if (utcMs < from) return this.hold(quiet, from);
      if (utcMs < to) return this.hold(from, to, orbit);
      quiet = to;
    }
    return this.hold(quiet, (key + 1) * STRETCH);
  }

  private async fetch() {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const orbit = await this.read(),
        { pieces } = orbit,
        // TT − UTC is the same through the file.
        offset = instant(Date.now()).ttSec - Date.now() / 1000;
      this.failures = 0;
      this.orbit = orbit;
      this.first = (pieces[0]!.from - offset) * 1000;
      this.last = (pieces.at(-1)!.to - offset) * 1000;
      this.stretches.clear();
      this.undecided();
    } catch {
      // Without it the sky is as it was.
      const wait = RETRY[this.failures++];
      if (wait) setTimeout(() => void this.fetch(), wait);
    } finally {
      this.fetching = false;
    }
  }

  /** Has the times of a stretch looked for. The last one that was asked for comes next, and one that is passed over for it is not
   *  lost: as long as nothing is known of the time shown, way() asks in every frame. */
  private look(key: number) {
    this.wanted = key;
    if (!this.searching) void this.search();
  }
  private async search() {
    this.searching = true;
    while (this.wanted !== undefined) {
      const key = this.wanted,
        { orbit, site, dut1, ephemeris } = this,
        from = key * STRETCH,
        to = from + STRETCH;
      this.wanted = undefined;
      if (!orbit || !site || this.stretches.has(key)) continue;
      let windows: readonly Window[] = [];
      try {
        // Light leaves the Sun minutes before.
        for (const t of [from - HOUR, to + HOUR]) await ephemeris.prepare(instant(t).tdbSec);
        await idle();
        // Another is wanted by now: a hand turns the time.
        if (this.wanted !== undefined && this.wanted !== key && this.wanted !== key + 1) continue;
        windows = passes({ orbit, ephemeris, site, eop: { dut1 }, above: lowest(site) }, from, to).map(
          ({ rise, set }) => [rise?.utcMs ?? from, set?.utcMs ?? to],
        );
      } catch (error) {
        // That is no answer, and must not stay one.
        console.warn((error as Error).message);
        const none = windows;
        setTimeout(() => {
          if (this.stretches.get(key) !== none) return;
          this.stretches.delete(key);
          this.undecided();
        }, REST);
      }
      if (this.orbit === orbit && this.site === site && this.dut1 === dut1) this.stretches.set(key, windows);
    }
    this.searching = false;
  }
}
