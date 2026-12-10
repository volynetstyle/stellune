// Time scales. The application clock is UTC (JavaScript milliseconds). Every physical quantity is a function of
// the absolute instant; nothing depends on how many frames or steps led to it.
//
//   TAI = UTC + ΔAT (leap seconds, NAIF0012 / IERS Bulletin C; 1972 onward)
//   TT  = TAI + 32.184 s
//   TDB = TT + periodic term (Fairhead & Bretagnon, two leading terms, < 30 µs error)
//   UT1 = UTC + DUT1, with |DUT1| < 0.9 s by definition of UTC; DUT1 is a parameter (default 0).
// Before 1972 UTC had no integer leap seconds; there TT − UT1 comes from the Espenak–Meeus ΔT polynomials and
// UTC is taken as UT1.

export const J2000_UTC_MS = Date.UTC(2000, 0, 1, 12);
export const SECONDS_PER_DAY = 86400;
export const DAYS_PER_CENTURY = 36525;

/** [UTC ms at which the offset begins, TAI − UTC in seconds], from NAIF0012 (valid through at least 2026). */
const LEAP_SECONDS: readonly (readonly [number, number])[] = [
  [Date.UTC(1972, 0, 1), 10],
  [Date.UTC(1972, 6, 1), 11],
  [Date.UTC(1973, 0, 1), 12],
  [Date.UTC(1974, 0, 1), 13],
  [Date.UTC(1975, 0, 1), 14],
  [Date.UTC(1976, 0, 1), 15],
  [Date.UTC(1977, 0, 1), 16],
  [Date.UTC(1978, 0, 1), 17],
  [Date.UTC(1979, 0, 1), 18],
  [Date.UTC(1980, 0, 1), 19],
  [Date.UTC(1981, 6, 1), 20],
  [Date.UTC(1982, 6, 1), 21],
  [Date.UTC(1983, 6, 1), 22],
  [Date.UTC(1985, 6, 1), 23],
  [Date.UTC(1988, 0, 1), 24],
  [Date.UTC(1990, 0, 1), 25],
  [Date.UTC(1991, 0, 1), 26],
  [Date.UTC(1992, 6, 1), 27],
  [Date.UTC(1993, 6, 1), 28],
  [Date.UTC(1994, 6, 1), 29],
  [Date.UTC(1996, 0, 1), 30],
  [Date.UTC(1997, 6, 1), 31],
  [Date.UTC(1999, 0, 1), 32],
  [Date.UTC(2006, 0, 1), 33],
  [Date.UTC(2009, 0, 1), 34],
  [Date.UTC(2012, 6, 1), 35],
  [Date.UTC(2015, 6, 1), 36],
  [Date.UTC(2017, 0, 1), 37],
];

export function taiMinusUtc(utcMs: number): number | undefined {
  for (let i = LEAP_SECONDS.length - 1; i >= 0; i--)
    if (utcMs >= LEAP_SECONDS[i]![0]) return LEAP_SECONDS[i]![1];
  return undefined;
}

/** Espenak & Meeus (NASA, 2006) ΔT = TT − UT1 polynomials, used only before 1972. */
function deltaTPolynomial(year: number): number {
  if (year < 1900) {
    const t = year - 1860;
    return (
      7.62 +
      0.5737 * t -
      0.251754 * t ** 2 +
      0.01680668 * t ** 3 -
      0.0004473624 * t ** 4 +
      t ** 5 / 233174
    );
  }
  if (year < 1920) {
    const t = year - 1900;
    return (
      -2.79 +
      1.494119 * t -
      0.0598939 * t ** 2 +
      0.0061966 * t ** 3 -
      0.000197 * t ** 4
    );
  }
  if (year < 1941) {
    const t = year - 1920;
    return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3;
  }
  if (year < 1961) {
    const t = year - 1950;
    return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547;
  }
  const t = year - 1975;
  return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718;
}

export interface Instant {
  /** UTC, JavaScript milliseconds. */
  readonly utcMs: number;
  /** TT seconds past J2000.0 (2000-01-01 12:00 TT). */
  readonly ttSec: number;
  /** TDB seconds past J2000.0 — the ephemeris argument. */
  readonly tdbSec: number;
  /** UT1 days past J2000.0 — the Earth rotation argument. */
  readonly ut1Days: number;
  /** TT − UT1 in seconds. */
  readonly deltaT: number;
}

export function instant(utcMs: number, dut1Seconds = 0): Instant {
  if (!Number.isFinite(utcMs))
    throw new RangeError("UTC instant must be finite");
  const leap = taiMinusUtc(utcMs);
  const sinceJ2000 = (utcMs - J2000_UTC_MS) / 1000;
  let ttSec: number, ut1Sec: number;
  if (leap !== undefined) {
    ttSec = sinceJ2000 + leap + 32.184;
    ut1Sec = sinceJ2000 + dut1Seconds;
  } else {
    const year = 2000 + sinceJ2000 / (365.25 * SECONDS_PER_DAY);
    ut1Sec = sinceJ2000;
    ttSec = sinceJ2000 + deltaTPolynomial(year);
  }
  // Fairhead & Bretagnon (1990), leading terms; g is the Earth's mean anomaly.
  const g = (357.53 + 0.98560028 * (ttSec / SECONDS_PER_DAY)) * (Math.PI / 180);
  const tdbSec = ttSec + 0.001657 * Math.sin(g) + 0.000022 * Math.sin(2 * g);
  return {
    utcMs,
    ttSec,
    tdbSec,
    ut1Days: ut1Sec / SECONDS_PER_DAY,
    deltaT: ttSec - ut1Sec,
  };
}

/** Julian centuries of TT past J2000. */
export const ttCenturies = (t: Instant) =>
  t.ttSec / SECONDS_PER_DAY / DAYS_PER_CENTURY;
/** Days of TDB past J2000 (the PCK argument). */
export const tdbDays = (t: Instant) => t.tdbSec / SECONDS_PER_DAY;
