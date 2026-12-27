// The clock on the wall at the observer's place, with its summer time, from the browser's own time zone data. The sky
// and the links to it stay in UTC.
const QUARTER = 900_000;

export class Zone {
  readonly name: string;
  private readonly format: Intl.DateTimeFormat;
  /** Offsets by quarter of an hour: a frame asks for the same few. */
  private readonly offsets = new Map<number, number>();

  constructor(name: string) {
    this.name = name;
    this.format = new Intl.DateTimeFormat('en-US', {
      timeZone: name,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  }

  /** Local time less UTC, ms. */
  offset(utcMs: number): number {
    const quarter = Math.floor(utcMs / QUARTER),
      known = this.offsets.get(quarter);
    if (known !== undefined) return known;
    const at = quarter * QUARTER,
      field: Record<string, number> = {};
    for (const { type, value } of this.format.formatToParts(at)) field[type] = Number(value);
    const offset = Date.UTC(field.year!, field.month! - 1, field.day, field.hour, field.minute, field.second) - at;
    if (this.offsets.size > 2000) this.offsets.clear();
    this.offsets.set(quarter, offset);
    return offset;
  }

  /** A time whose UTC fields read as the local clock. */
  local(utcMs: number) {
    return utcMs + this.offset(utcMs);
  }

  /** The instant of a local time. Of one that the clock shows twice the first, and one that it skips moves on by the gap. */
  utc(localMs: number) {
    const day = 86_400_000,
      before = localMs - this.offset(localMs - day),
      after = localMs - this.offset(localMs + day);
    return this.local(before) === localMs || this.local(after) !== localMs ? before : after;
  }

  /** As UTC+3 or UTC−3:30. */
  label(utcMs: number) {
    const minutes = Math.round(this.offset(utcMs) / 60_000),
      size = Math.abs(minutes);
    if (!size) return 'UTC';
    const rest = size % 60;
    return `UTC${minutes < 0 ? '−' : '+'}${Math.floor(size / 60)}${rest ? ':' + String(rest).padStart(2, '0') : ''}`;
  }
}

/** The zone of a ship at this longitude: the nearest whole hour. */
export function nautical(longitude: number) {
  const hours = Math.round(longitude / 15);
  return new Zone(hours ? `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}` : 'UTC');
}

/** The zone of any place. The map of zones is loaded for it. */
export async function zoneAt(latitude: number, longitude: number) {
  try {
    const { default: lookup } = await import('@photostructure/tz-lookup');
    const name = lookup(latitude, longitude);
    // Browsers of a few years ago know only the old spelling.
    return new Zone(name === 'Europe/Kyiv' ? 'Europe/Kiev' : name);
  } catch {
    return nautical(longitude);
  }
}
