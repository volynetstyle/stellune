import type { Locale } from '../data/localization/locale.ts';

const cache = new Map<Locale, ReturnType<typeof buildFormatters>>();
function buildFormatters(locale: Locale) {
  const number = (digits: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    });
  return {
    clock: new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }),
    calendar: new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    short: new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
    numbers: [0, 1, 2, 3, 4].map(number),
    percent: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    metres: new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'meter',
      unitDisplay: 'short',
      maximumFractionDigits: 0,
    }),
  };
}
export function createFormatters(locale: () => Locale) {
  const get = () => {
    const value = locale();
    let formatters = cache.get(value);
    if (!formatters) {
      formatters = buildFormatters(value);
      cache.set(value, formatters);
    }
    return formatters;
  };
  const number = (value: number, digits = 1) => get().numbers[digits]!.format(value);
  return {
    number,
    percent: (value: number) => get().percent.format(value),
    metres: (value: number) => get().metres.format(value),
    degree: (value: number) => `${number(value)}°`,
    fieldOfView: (value: number) =>
      value >= 1
        ? `${number(value)}°`
        : value >= 1 / 60
          ? `${number(value * 60)}′`
          : `${number(value * 3600)}″`,
    signedDegree: (value: number) => `${value >= 0 ? '+' : '−'}${number(Math.abs(value))}°`,
    utcClock: { format: (date: Date) => get().clock.format(date) },
    utcCalendar: { format: (date: Date) => get().calendar.format(date) },
    shortUtc: { format: (date: Date) => get().short.format(date) },
  };
}
