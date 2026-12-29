// The dial beside the clock: a ring of marks that turns behind a small circle, by one mark a second. When the
// time runs faster than its marks can be told apart, it goes on to the next unit, as a gear does: minutes, hours, days.
// So it always shows how fast and which way the time goes, and the circle never whirls.
import type { Zone } from '../places/zone.ts';

export const UNITS = [
  { name: 'second', ms: 1000, count: 60 },
  { name: 'minute', ms: 60_000, count: 60 },
  { name: 'hour', ms: 3_600_000, count: 24 },
  { name: 'day', ms: 86_400_000, count: 0 },
] as const;
/** After so many marks the ring looks the same again. How far apart they are is for timeline.css. */
const MARKS = 120;
/** More marks a second than this are not told apart. A finer unit comes back only well under it. */
const FAST = 12,
  BACK = 8;
/** Up to this many a second it ticks from mark to mark; faster, it turns evenly. */
const TICKS = 3;
/** The speed of a hand on the tape is taken over this time, ms, and it has come to rest after this. */
const SMOOTH = 120,
  REST = 250;
/** By day the sky has four frames a second (src/app/runtime/stillness.ts), and a tick keeps its own time. It is shown
 *  this early, ms, or a frame just before a second would take it back. */
const LEAD = 50;

/** The unit to show at `speed`, times that of the clock on the wall, when `was` is shown. */
export function gear(speed: number, was = 0) {
  const marks = (unit: number) => (speed * 1000) / UNITS[unit]!.ms;
  let unit = was;
  while (unit < UNITS.length - 1 && marks(unit) > FAST) unit++;
  while (unit > 0 && marks(unit - 1) <= BACK) unit--;
  return unit;
}

const round = (value: number, by: number) => ((value % by) + by) % by;

export class Dial {
  private readonly ring: SVGElement;
  private readonly mark: HTMLElement;
  private unit = -1;
  /** The mark in the circle, counted from the beginning of time, and by how many the ring is turned. */
  private at = NaN;
  private turned = 0;
  private flows = false;
  private speed = 0;
  /** The last frame. */
  private utcMs = NaN;
  private now = 0;
  private rate = 0;
  private jumps = 0;
  private zone?: Zone;
  private resting = 0;
  private due = 0;

  constructor(
    private readonly clock: HTMLElement,
    private readonly calm: () => boolean,
  ) {
    this.ring = clock.querySelector('svg')!;
    this.mark = clock.querySelector('.mark')!;
  }

  /** `jumps` counts the times that the time was set to another, which is no speed. */
  draw(utcMs: number, zone: Zone, rate: number, jumps: number, now: number) {
    const past = now - this.now,
      by = utcMs - this.utcMs,
      moves = !rate && jumps === this.jumps && past > 0 && !!by && !Number.isNaN(by);
    this.utcMs = utcMs;
    this.now = now;
    this.rate = rate;
    this.jumps = jumps;
    this.zone = zone;
    let unit = Math.max(0, this.unit);
    if (rate) {
      this.speed = Math.abs(rate);
      unit = gear(this.speed);
    } else if (moves) {
      this.speed += (Math.abs(by) / past - this.speed) * (1 - Math.exp(-past / SMOOTH));
      unit = gear(this.speed, unit);
    }
    if (rate || moves) {
      clearTimeout(this.resting);
      this.resting = 0;
    } else if (this.speed && !this.resting) this.resting = window.setTimeout(this.rest, REST);
    this.show(unit, utcMs + LEAD * rate);
  }

  /** Time that has come to rest is read to the second. */
  private readonly rest = () => {
    this.resting = this.speed = 0;
    this.show(0, this.utcMs);
  };

  /** A tick between two frames that are far apart. */
  private readonly tick = () => {
    this.due = 0;
    this.show(this.unit, this.utcMs + (performance.now() - this.now + LEAD) * this.rate);
  };

  private show(unit: number, utcMs: number) {
    const { ms, count, name } = UNITS[unit]!,
      local = this.zone!.local(utcMs),
      exact = local / ms,
      at = Math.floor(exact),
      marks = (this.speed * 1000) / ms,
      flows = marks > TICKS && !this.calm(),
      stops = this.flows && !flows;
    if (unit !== this.unit) {
      // The ring of another unit stands elsewhere: it comes up there, and does not turn to it.
      if (this.unit >= 0 && !this.calm()) this.ring.animate([{ opacity: 0 }, { opacity: 1 }], 300);
      this.unit = unit;
      this.clock.dataset.unit = name;
      this.at = NaN;
    }
    if (flows !== this.flows) this.clock.toggleAttribute('data-flows', (this.flows = flows));
    if (flows) this.turn(round(exact, MARKS));
    // The short way round, also from 59 to 0.
    if (!flows && (stops || at !== this.at))
      this.turn(Math.round(this.turned + round(at - this.turned + MARKS / 2, MARKS) - MARKS / 2));
    if (at !== this.at) {
      this.at = at;
      const value = count ? round(at, count) : new Date(local).getUTCDate();
      this.mark.textContent = String(value).padStart(2, '0');
    }
    const left = (this.rate < 0 ? exact - at : 1 - (exact - at)) / marks;
    if (this.rate && !flows && !this.due && left < 0.3)
      this.due = window.setTimeout(this.tick, 1000 * left + LEAD - 15);
  }

  private turn(marks: number) {
    this.ring.style.setProperty('--turned', String((this.turned = marks)));
  }
}
