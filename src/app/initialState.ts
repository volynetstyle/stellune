import { DEFAULT_LOCALE, isLocale, type Locale } from '../data/localization/locale.ts';

export interface AppInitialState {
  initialDate: string;
  initialLocale: Locale;
}

const KYIV_TIME_ZONE = 'Europe/Kyiv';
const FALLBACK_KYIV_OFFSET_MINUTES = 180;

const calendarFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: KYIV_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const offsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: KYIV_TIME_ZONE,
  timeZoneName: 'longOffset',
});

const OFFSET_PATTERN = /^GMT([+-])(\d{2}):(\d{2})$/;

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  for (const part of parts) {
    if (part.type === type) {
      return Number(part.value);
    }
  }

  throw new Error(`Intl formatter did not return "${type}".`);
}

function getKyivOffsetMinutes(timestamp: number): number {
  const parts = offsetFormatter.formatToParts(timestamp);

  for (const part of parts) {
    if (part.type !== 'timeZoneName') continue;

    const match = OFFSET_PATTERN.exec(part.value);

    if (!match) break;

    const offset = Number(match[2]) * 60 + Number(match[3]);

    return match[1] === '+' ? offset : -offset;
  }

  return FALLBACK_KYIV_OFFSET_MINUTES;
}

/** Start at 22:00 in Kyiv on the supplied calendar day, including DST. */
export function createInitialState(
  now = new Date(),
  initialLocale: Locale = DEFAULT_LOCALE,
): AppInitialState {
  const parts = calendarFormatter.formatToParts(now);

  const year = getPart(parts, 'year');
  const month = getPart(parts, 'month');
  const day = getPart(parts, 'day');

  const wallTime = Date.UTC(year, month - 1, day, 22);
  const offsetMinutes = getKyivOffsetMinutes(wallTime);

  return {
    initialLocale,
    initialDate: new Date(wallTime - offsetMinutes * 60_000).toISOString(),
  };
}

export function serializeInitialState(state: AppInitialState): string {
  return JSON.stringify(state).replace(/</g, '\\u003c');
}

export function parseInitialState(value: string | null | undefined): AppInitialState | null {
  if (!value) return null;

  try {
    const parsed: unknown = JSON.parse(value);

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('initialDate' in parsed) ||
      typeof parsed.initialDate !== 'string'
    ) {
      return null;
    }

    const timestamp = Date.parse(parsed.initialDate);

    if (!Number.isFinite(timestamp)) {
      return null;
    }

    return {
      initialLocale:
        'initialLocale' in parsed && isLocale(parsed.initialLocale)
          ? parsed.initialLocale
          : DEFAULT_LOCALE,
      initialDate: new Date(timestamp).toISOString(),
    };
  } catch {
    return null;
  }
}
