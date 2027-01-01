// The International Space Station in the planetarium: its way is fetched once a reader asks for it, and from then on it is in
// the sky, with its next passes and its path. What the card says of them: src/app/ui/station.tsx.
import { peek, set, signal } from 'reflex-quant';
import type { Ephemeris } from '../../astro/ephemeris.ts';
import type { Orbit } from '../../astro/orbit.ts';
import type { Site } from '../../astro/earth.ts';
import type { Sky } from '../../astro/sky.ts';
import { instant } from '../../astro/time.ts';
import { readWay } from '../../services/orbits.ts';
import { state } from '../state/settings.ts';
import { findPasses, pathOf, upcoming, type StationPass, type Step } from './stationPass.ts';

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
/** So long the time has to stand, ms of the page, before anything is fetched or looked for: a hand may still be drawing it. */
const SETTLE = 300;
/** Passes are looked for so far ahead, until so many are seen. */
const AHEAD = 5 * DAY,
  MOST = 5;
/** The way is read from before the time shown to after its passes, and read again when NASA may have published another. */
const MARGIN = DAY,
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

interface Read {
  /** Of the time shown, UTC ms: while it stays between them, this is the way. */
  from: number;
  to: number;
  /** When it was asked for, by the clock of the page. */
  at: number;
  failed: boolean;
}
interface Search {
  orbit: Orbit;
  site: Site;
  dut1: number;
  from: number;
}

export class Station {
  private asked = false;
  private orbit?: Orbit;
  private read?: Read;
  private search?: Search;
  /** What the passes at hand were found for. */
  private found?: Search;
  constructor(private readonly ephemeris: Ephemeris) {}

  /** A reader asks for it. */
  want() {
    this.asked = true;
    if (this.read?.failed) this.read = undefined;
  }

  /** Its way around this time, as far as it has come. */
  way(utcMs: number): Orbit | undefined {
    if (!this.asked) return undefined;
    const { read } = this,
      now = performance.now();
    const good = read && utcMs >= read.from && utcMs <= read.to && now - read.at < (read.failed ? REST : FRESH);
    if (!good) void this.fetch(utcMs, now);
    return this.orbit;
  }

  private async fetch(utcMs: number, at: number) {
    const mine: Read = (this.read = { from: utcMs - MARGIN / 2, to: utcMs + MARGIN / 2, at, failed: false });
    await new Promise((resolve) => setTimeout(resolve, SETTLE));
    if (this.read !== mine) return;
    try {
      const tt = (ms: number) => instant(ms).ttSec,
        orbit = await readWay(tt(utcMs - MARGIN), tt(utcMs + AHEAD + MARGIN));
      if (this.read !== mine) return;
      this.orbit = orbit;
      set(trouble, orbit ? '' : UNKNOWN);
      if (!orbit) this.forget();
    } catch (error) {
      if (this.read !== mine) return;
      console.warn((error as Error).message);
      mine.failed = true;
      if (!this.orbit) set(trouble, OFFLINE);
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
    const { orbit } = this;
    if (!this.asked || !orbit) return;
    const { utcMs } = sky.instant,
      { site } = sky,
      { dut1 } = state;
    const same = (s: Search | undefined) =>
      s && s.orbit === orbit && s.site === site && s.dut1 === dut1 && utcMs >= s.from && utcMs < s.from + DAY / 2;
    if (!same(this.search)) void this.look({ orbit, site, dut1, from: utcMs - 15 * MINUTE }, utcMs);
    const { found } = this,
      pass = found && upcoming(peek(coming) ?? [], utcMs);
    if (pass === peek(next)) return;
    set(next, pass);
    set(path, pass ? pathOf({ ...found!, ephemeris: this.ephemeris }, pass) : []);
  }

  private async look(mine: Search, utcMs: number) {
    const { ephemeris, found } = this;
    this.search = mine;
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
      await new Promise((resolve) => setTimeout(resolve, SETTLE));
      if (!wanted()) return;
      // Light leaves the Sun minutes before.
      for (const t of [mine.from - HOUR, until + HOUR]) await ephemeris.prepare(instant(t).tdbSec);
      const passes = await findPasses({ ...mine, ephemeris }, mine.from, until, MOST, pause);
      if (!wanted()) return;
      this.found = mine;
      set(coming, passes);
    } catch (error) {
      if (error !== LET_GO) console.warn((error as Error).message);
    }
  }
}
const LET_GO = new Error('Another search has begun'),
  UNKNOWN = 'Its way is known from January 2021 to about two weeks from now. Choose a time between them.',
  OFFLINE = 'Its way could not be loaded. It is tried again in a minute.';
