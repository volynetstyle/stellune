export const MIN_DATE = Date.UTC(1900, 0, 1);
export const MAX_DATE = Date.UTC(2100, 11, 31, 23, 59, 59);

/** A monotonic wall-clock delta drives a UTC instant. No frame-rate dependence. */
export class SimulationClock {
  private instant: number;
  private rate = 1;
  constructor(date: Date) {
    this.instant = this.validInstant(date);
  }
  get date() {
    return new Date(this.instant);
  }
  get speed() {
    return this.rate;
  }
  setDate(date: Date) {
    this.instant = this.validInstant(date);
  }
  setSpeed(rate: number) {
    if (!Number.isFinite(rate) || Math.abs(rate) > 86400)
      throw new RangeError('Invalid time speed.');
    this.rate = rate;
  }
  advance(realSeconds: number): Date;
  advance(realSeconds: number, materializeDate: false): undefined;
  advance(realSeconds: number, materializeDate = true): Date | undefined {
    if (!Number.isFinite(realSeconds) || realSeconds < 0)
      throw new RangeError('Invalid time interval.');
    const next = this.instant + realSeconds * this.rate * 1000;
    this.instant = Math.max(MIN_DATE, Math.min(MAX_DATE, next));
    if (this.instant !== next) this.rate = 0;
    return materializeDate ? this.date : undefined;
  }
  private validInstant(date: Date) {
    const instant = date.getTime();
    if (!Number.isFinite(instant) || instant < MIN_DATE || instant > MAX_DATE) {
      throw new RangeError('Choose a date between 1900 and 2100.');
    }
    return instant;
  }
}
