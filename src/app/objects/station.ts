// The International Space Station in the planetarium. It is in the sky whether anybody has chosen it or not (overhead.ts). Here is
// what a reader gets who has: its next passes and its path.
// What the card says of them: src/app/ui/station.tsx.
import { peek, set, signal } from 'reflex-quant';
import { STATION } from '../../astro/catalog.ts';
import type { Ephemeris } from '../../astro/ephemeris.ts';
import type { Orbit } from '../../astro/orbit.ts';
import type { Site } from '../../astro/earth.ts';
import type { Sky } from '../../astro/sky.ts';
import { instant } from '../../astro/time.ts';
import { readWay } from '../../services/orbits.ts';
import { state } from '../state/settings.ts';
import { selected } from '../state/shown.ts';
import { Overhead } from './overhead.ts';
import { findPasses, pathOf, upcoming, type StationPass, type Step } from './stationPass.ts';

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
/** So long the time has to stand, ms of the page, before anything more is fetched or looked for: a hand may still be drawing it.
 *  Who has just chosen the station does not wait for that. */
const SETTLE = 300;
/** Passes are looked for so far ahead, until so many are seen. */
const AHEAD = 5 * DAY,
  MOST = 5;
/** The way is read from before the time shown to after its passes, and read again when NASA may have published another. */
const MARGIN = DAY,
  /** Passes are looked for from so long before the time shown. */
  PAST = 15 * MINUTE,
  FRESH = 6 * HOUR,
  /** After a failure. */
  REST = MINUTE;

/** Why it is not shown; empty if it is, or is on its way. */
export const trouble = signal('');
/** The passes ahead; undefined while they are looked for. */
export const coming = signal<readonly StationPass[] | undefined>(undefined);
/** The one that is going on or comes next, and its path. */
export const next = signal<StationPass | undefined>(undefined);
export const path = signal<readonly Step[]>([]);
/** Whether that one has begun: what is going on is not the next. */
export const begun = signal(false);

interface Read {
  /** Of the time shown, UTC ms: while it stays between them, this is the way. */
  from: number;
  to: number;
  /** When it was asked for, by the clock of the page. */
  at: number;
  failed: boolean;
  /** Until it has come, the one before it, if that goes on far enough. */
  orbit?: Orbit;
}
interface Search {
  orbit: Orbit;
  site: Site;
  dut1: number;
  from: number;
}

export class Station {
  /** Whether the days around now are not enough: too few passes are seen in them. */
  private beyond = false;
  private readonly overhead: Overhead;
  private read?: Read;
  private search?: Search;
  private looked = false;
  /** The time of the last frame, UTC ms. */
  private shown = 0;
  /** What the passes at hand were found for. */
  private found?: Search;
  constructor(private readonly ephemeris: Ephemeris) {
    this.overhead = new Overhead(ephemeris);
  }

  /** The first sky is there. A check that did not ask for what is outside its own files has a sky without the station, until it
   *  chooses it (checks/browser.mts). */
  begin() {
    if ((globalThis as { archive?: boolean }).archive !== false) this.overhead.begin();
  }

  /** A reader asks for it. */
  want() {
    this.overhead.begin();
    if (this.read?.failed) this.read = undefined;
  }

  /** Its way around this time, as far as it has come. Who has chosen it is told where it is under the horizon too, where the
   *  picture does not show it. */
  way(utcMs: number, site: Site): Orbit | undefined {
    const { overhead } = this;
    return overhead.way(utcMs, site, state.dut1) ?? (peek(selected) === STATION ? overhead.at(utcMs) : undefined);
  }

  /** Its way for the passes of the next days. */
  private ahead(utcMs: number): Orbit | undefined {
    // What the page has already is not fetched again.
    const near = this.beyond ? undefined : this.overhead.covering(utcMs - PAST, utcMs + DAY);
    if (near) {
      this.read = undefined;
      if (peek(trouble)) set(trouble, '');
      return near;
    }
    const { read } = this,
      now = performance.now(),
      here = read && utcMs >= read.from && utcMs <= read.to;
    // What was said of another time.
    if (!here && peek(trouble)) set(trouble, '');
    if (!here || now - read.at >= (read.failed ? REST : FRESH)) void this.fetch(utcMs, now);
    return this.read?.orbit;
  }

  private async fetch(utcMs: number, at: number) {
    const last = this.read,
      mine: Read = (this.read = { from: utcMs - MARGIN / 2, to: utcMs + MARGIN / 2, at, failed: false });
    if (last && utcMs >= last.from && utcMs <= last.to + MARGIN) mine.orbit = last.orbit;
    if (last) await new Promise((resolve) => setTimeout(resolve, SETTLE));
    if (this.read !== mine) return;
    try {
      const tt = (ms: number) => instant(ms).ttSec,
        orbit = await readWay(tt(utcMs - MARGIN), tt(utcMs + AHEAD + MARGIN));
      if (this.read !== mine) return;
      mine.orbit = orbit;
      set(trouble, orbit ? '' : UNKNOWN);
    } catch (error) {
      if (this.read !== mine) return;
      console.warn((error as Error).message);
      mine.failed = true;
      if (!mine.orbit) set(trouble, OFFLINE);
    }
  }
  private forget() {
    this.search = this.found = undefined;
    set(coming, undefined);
    set(next, undefined);
    set(path, []);
  }

  /** Once a frame: looks for the passes again when the place, the way or the time asks for it, and says which is next. */
  follow(sky: Sky) {
    if (peek(selected) !== STATION) return;
    const { utcMs } = sky.instant,
      { site } = sky,
      { dut1 } = state,
      orbit = this.ahead(utcMs);
    // Passes of another time are none of the next ones.
    if (this.found && (utcMs < this.found.from || utcMs >= this.found.from + AHEAD)) this.forget();
    if (!orbit) return;
    const same = (s: Search | undefined) =>
      s && s.orbit === orbit && s.site === site && s.dut1 === dut1 && utcMs >= s.from && utcMs < s.from + DAY / 2;
    if (!same(this.search)) void this.look({ orbit, site, dut1, from: utcMs - PAST }, utcMs);
    this.shown = utcMs;
    this.tell();
  }

  /** Says which pass is the next one at the time shown, and its path. */
  private tell() {
    const { found, shown: utcMs } = this,
      pass = found && upcoming(peek(coming) ?? [], utcMs);
    set(begun, !!pass && utcMs >= (pass.seen?.from ?? pass.from).utcMs);
    if (pass === peek(next)) return;
    set(next, pass);
    set(path, pass ? pathOf({ ...found!, ephemeris: this.ephemeris }, pass) : []);
  }

  private async look(mine: Search, utcMs: number) {
    const { ephemeris, found, looked } = this;
    this.search = mine;
    this.looked = true;
    // Of another place nothing holds.
    if (found && found.site !== mine.site) {
      this.found = undefined;
      set(coming, undefined);
    }
    const until = utcMs + AHEAD,
      wanted = () => this.search === mine;
    const pause = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      if (!wanted()) throw LET_GO;
    };
    try {
      if (looked) await new Promise((resolve) => setTimeout(resolve, SETTLE));
      if (!wanted()) return;
      // Light leaves the Sun minutes before.
      for (const t of [mine.from - HOUR, until + HOUR]) await ephemeris.prepare(instant(t).tdbSec);
      const passes = await findPasses({ ...mine, ephemeris }, mine.from, until, MOST, pause);
      if (!wanted()) return;
      this.found = mine;
      set(coming, passes);
      // With the list, and not a frame after it: the card changes once.
      this.tell();
      if (!this.beyond && mine.orbit === this.overhead.covering(utcMs, utcMs))
        this.beyond = passes.filter(({ seen }) => seen).length < MOST;
    } catch (error) {
      if (error !== LET_GO) console.warn((error as Error).message);
    }
  }
}
const LET_GO = new Error('Another search has begun'),
  UNKNOWN = 'Its way is known from January 2021 to about two weeks from now. Choose a time between them.',
  OFFLINE = 'Its way could not be loaded. It is tried again in a minute.';
