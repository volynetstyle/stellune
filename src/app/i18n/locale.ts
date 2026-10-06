import { catalog } from './catalog.ts';

export const LOCALES = ['uk', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_KEY = 'stellune:language:v1';
export const LOCALE_COOKIE = 'stellune-language';
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}
export function matchLocale(value: string): Locale | undefined {
  try {
    const language = new Intl.Locale(value).language;
    return isLocale(language) ? language : undefined;
  } catch {
    return undefined;
  }
}
export function negotiateLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const matched = matchLocale(language);
    if (matched) return matched;
  }
  return DEFAULT_LOCALE;
}
export function requestLocale(request: Request): Locale {
  const query = new URL(request.url).searchParams.get('lang');
  if (isLocale(query)) return query;
  const saved = request.headers
    .get('cookie')
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);
  if (isLocale(saved)) return saved;
  const preferences = (request.headers.get('accept-language') ?? '')
    .split(',')
    .map((entry, index) => {
      const [tag, ...parameters] = entry.trim().split(';');
      const quality = parameters.find((value) => value.trim().startsWith('q='));
      return {
        tag: tag ?? '',
        quality: quality ? Number(quality.trim().slice(2)) : 1,
        index,
      };
    })
    .filter((value) => value.quality > 0 && value.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  return negotiateLocale(preferences.map((value) => value.tag));
}

const extras: Record<string, { en: string; uk: string }> = {
  day: { en: 'day', uk: 'день' },
  'One hand': { en: 'One hand', uk: 'Однією рукою' },
  Standard: { en: 'Standard', uk: 'Звичайний' },
  'Move controls to thumb zone': {
    en: 'Move controls to thumb zone',
    uk: 'Перемістити елементи в зону великого пальця',
  },
  'Use standard time controls': {
    en: 'Use standard time controls',
    uk: 'Повернути звичайне розташування керування часом',
  },
  'Scrub through the UTC day': {
    en: 'Scrub through the UTC day',
    uk: 'Переміщення часом доби UTC',
  },
  'Set simulation time within this UTC day': {
    en: 'Set simulation time within this UTC day',
    uk: 'Задати час симуляції в межах цієї доби UTC',
  },
  'Fine time adjustments': {
    en: 'Fine time adjustments',
    uk: 'Точне налаштування часу',
  },
  'Time speed': { en: 'Time speed', uk: 'Швидкість часу' },
  'Back one hour': { en: 'Back one hour', uk: 'На годину назад' },
  'Back one minute': { en: 'Back one minute', uk: 'На хвилину назад' },
  'Forward one minute': { en: 'Forward one minute', uk: 'На хвилину вперед' },
  'Forward one hour': { en: 'Forward one hour', uk: 'На годину вперед' },
  Days: { en: 'Days', uk: 'Дні' },
  Hours: { en: 'Hours', uk: 'Години' },
  Minutes: { en: 'Minutes', uk: 'Хвилини' },
  'Radial time control': { en: 'Radial time control', uk: 'Кругове керування часом' },
  Fine: { en: 'Fine', uk: 'Точно' },
  Medium: { en: 'Medium', uk: 'Середньо' },
  Coarse: { en: 'Coarse', uk: 'Грубо' },
  'Rotate around ring to move time': {
    en: 'Rotate around ring to move time',
    uk: 'Поверніть палець по колу, щоб змінити час',
  },
  'Time stopped': { en: 'Time stopped', uk: 'Час зупинено' },
  'Time running': { en: 'Time running', uk: 'Час іде' },
  Language: { en: 'Language', uk: 'Мова' },
  Automatic: { en: 'Automatic', uk: 'Автоматично' },
  'Browser language': { en: 'Browser language', uk: 'Мова браузера' },
  'Choose interface language': {
    en: 'Choose interface language',
    uk: 'Виберіть мову інтерфейсу',
  },
  '{percent} illuminated': {
    en: '{percent} illuminated',
    uk: 'Освітлено {percent} диска',
  },
  m: { en: 'm', uk: 'м' },
  h: { en: 'h', uk: 'год' },
  AU: { en: 'AU', uk: 'а.о.' },
  'Stellune — interactive planetarium and star map': {
    en: 'Stellune — interactive planetarium and star map',
    uk: 'Stellune — інтерактивний планетарій і карта зоряного неба',
  },
  'Explore the night sky: find stars and planets, change your observing time and location, and see how the atmosphere shapes celestial objects.':
    {
      en: 'Explore the night sky: find stars and planets, change your observing time and location, and see how the atmosphere shapes celestial objects.',
      uk: 'Досліджуйте зоряне небо: знаходьте зорі й планети, змінюйте час і місце спостереження та вивчайте вплив атмосфери на вигляд небесних об’єктів.',
    },
};
export function translate(
  locale: Locale,
  source: string,
  values: Record<string, string | number> = {},
): string {
  const normalized = source.replace(/\s+/g, ' ').trim();
  const entry = catalog[normalized as keyof typeof catalog] ?? extras[normalized];
  const text = entry?.[locale] ?? normalized;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
}
// Stable identifiers stay independent of the selected display language.
const starNames: Record<string, string> = {
  Sirius: 'Sirius',
  Vega: 'Vega',
  Arcturus: 'Arcturus',
  Capella: 'Capella',
  Rigel: 'Rigel',
  Betelgeuse: 'Betelgeuse',
  Procyon: 'Procyon',
  Altair: 'Altair',
  Deneb: 'Deneb',
  Polaris: 'Polaris',
  Aldebaran: 'Aldebaran',
  Antares: 'Antares',
  Spica: 'Spica',
  Pollux: 'Pollux',
  Fomalhaut: 'Fomalhaut',
  Regulus: 'Regulus',
  Castor: 'Castor',
  Canopus: 'Canopus',
};
export function objectName(locale: Locale, name: string): string {
  return translate(locale, starNames[name] ?? name);
}
export function searchAliases(name: string): string {
  return [name, ...LOCALES.map((locale) => objectName(locale, name))].join(' ');
}
export function localeName(value: Locale, displayLocale: Locale = value): string {
  return new Intl.DisplayNames(displayLocale, { type: 'language' }).of(value) ?? value;
}
