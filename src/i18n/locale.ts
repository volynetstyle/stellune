import { catalog } from "./catalog.ts";
import { LOCALES, type Locale } from "./negotiation.ts";
export * from "./negotiation.ts";

const extras: Record<string, { en: string; uk: string }> = {
  "Display brightness calibration": { en: "Display brightness calibration", uk: "Калібрування яскравості екрана" },
  "Enter measured or manufacturer values in cd/m². Output uses sRGB.": { en: "Enter measured or manufacturer values in cd/m². Output uses sRGB.", uk: "Введіть виміряні або паспортні значення в кд/м². Виведення — sRGB." },
  "Peak luminance": { en: "Peak luminance", uk: "Пікова яскравість" },
  "Black luminance": { en: "Black luminance", uk: "Яскравість чорного" },
  "Reflected ambient luminance": { en: "Reflected ambient luminance", uk: "Відбита яскравість оточення" },
  "Compensate limited display glare": { en: "Compensate limited display glare", uk: "Компенсувати обмежений блиск екрана" },
  "Using your display values": { en: "Using your display values", uk: "Використовуються ваші параметри екрана" },
  "Using an estimated 200 cd/m² display": { en: "Using an estimated 200 cd/m² display", uk: "Орієнтовні параметри екрана: 200 кд/м²" },
  "Aerosol optical depth": { en: "Aerosol optical depth", uk: "Оптична товщина аерозолів" },
  "Cloud shapes are simulated from coverage and wind; they are not observed cloud positions.": { en: "Cloud shapes are simulated from coverage and wind; they are not observed cloud positions.", uk: "Форми хмар моделюються за хмарністю й вітром, а не за спостереженими позиціями хмар." },
  "Local weather": { en: "Local weather", uk: "Місцева погода" },
  "Use local weather": { en: "Use local weather", uk: "Враховувати місцеву погоду" },
  "Atmosphere for this place and time": { en: "Atmosphere for this place and time", uk: "Атмосфера для цього місця й часу" },
  "Loading local weather…": { en: "Loading local weather…", uk: "Завантаження місцевої погоди…" },
  "Weather for the selected time": { en: "Weather for the selected time", uk: "Погода на вибраний час" },
  "Saved weather · connection unavailable": { en: "Saved weather · connection unavailable", uk: "Збережена погода · немає з’єднання" },
  "Weather unavailable · standard atmosphere": { en: "Weather unavailable · standard atmosphere", uk: "Погода недоступна · стандартна атмосфера" },
  "No forecast for this date · standard atmosphere": { en: "No forecast for this date · standard atmosphere", uk: "Немає прогнозу на цю дату · стандартна атмосфера" },
  "Standard atmosphere": { en: "Standard atmosphere", uk: "Стандартна атмосфера" },
  "Cloud cover": { en: "Cloud cover", uk: "Хмарність" },
  "Weather details": { en: "Weather details", uk: "Метеодані" },
  "Humidity": { en: "Humidity", uk: "Вологість" },
  "Surface pressure": { en: "Surface pressure", uk: "Тиск на поверхні" },
  "Visibility": { en: "Visibility", uk: "Видимість" },
  "Dew point": { en: "Dew point", uk: "Точка роси" },
  "Low / mid / high clouds": { en: "Low / mid / high clouds", uk: "Низькі / середні / високі хмари" },
  "Precipitation": { en: "Precipitation", uk: "Опади" },
  "Wind": { en: "Wind", uk: "Вітер" },
  "Updated": { en: "Updated", uk: "Оновлено" },
  "Refresh weather": { en: "Refresh weather", uk: "Оновити погоду" },
  "Cloud cover estimates average light loss. Individual clouds are not reconstructed.": {
    en: "Cloud cover estimates average light loss. Individual clouds are not reconstructed.",
    uk: "Хмарність визначає середнє послаблення світла. Окремі хмари не відтворюються." },
  "Modelled weather for the selected coordinates. Optical haze is estimated.": {
    en: "Modelled weather for the selected coordinates. Optical haze is estimated.",
    uk: "Модельні метеодані для вибраних координат. Оптичний серпанок оцінюється." },
  "hPa": { en: "hPa", uk: "гПа" },
  "km": { en: "km", uk: "км" },
  "mm/h": { en: "mm/h", uk: "мм/год" },
  "m/s": { en: "m/s", uk: "м/с" },
  Language: { en: "Language", uk: "Мова" },
  Automatic: { en: "Automatic", uk: "Автоматично" },
  "Browser language": { en: "Browser language", uk: "Мова браузера" },
  "Choose interface language": {
    en: "Choose interface language",
    uk: "Виберіть мову інтерфейсу",
  },
  "{percent} illuminated": {
    en: "{percent} illuminated",
    uk: "Освітлено {percent} диска",
  },
  m: { en: "m", uk: "м" },
  h: { en: "h", uk: "год" },
  "AU": { en: "AU", uk: "а.о." },
  "Stellune — interactive planetarium and star map": {
    en: "Stellune — interactive planetarium and star map",
    uk: "Stellune — інтерактивний планетарій і карта зоряного неба",
  },
  "Explore the night sky: find stars and planets, change your observing time and location, and see how the atmosphere shapes celestial objects.":
    {
      en: "Explore the night sky: find stars and planets, change your observing time and location, and see how the atmosphere shapes celestial objects.",
      uk: "Досліджуйте зоряне небо: знаходьте зорі й планети, змінюйте час і місце спостереження та вивчайте вплив атмосфери на вигляд небесних об’єктів.",
    },
};
export function translate(
  locale: Locale,
  source: string,
  values: Record<string, string | number> = {},
): string {
  const normalized = source.replace(/\s+/g, " ").trim();
  const entry =
    catalog[normalized as keyof typeof catalog] ?? extras[normalized];
  const text = entry?.[locale] ?? normalized;
  return text.replace(/\{(\w+)\}/g, (match, key: string) =>
    String(values[key] ?? match),
  );
}
// Stable identifiers stay independent of the selected display language.
const starNames: Record<string, string> = {
  Sirius: "Sirius",
  Vega: "Vega",
  Arcturus: "Arcturus",
  Capella: "Capella",
  Rigel: "Rigel",
  Betelgeuse: "Betelgeuse",
  Procyon: "Procyon",
  Altair: "Altair",
  Deneb: "Deneb",
  Polaris: "Polaris",
  Aldebaran: "Aldebaran",
  Antares: "Antares",
  Spica: "Spica",
  Pollux: "Pollux",
  Fomalhaut: "Fomalhaut",
  Regulus: "Regulus",
  Castor: "Castor",
  Canopus: "Canopus",
};
export function objectName(locale: Locale, name: string): string {
  return translate(locale, starNames[name] ?? name);
}
export function searchAliases(name: string): string {
  return [name, ...LOCALES.map((locale) => objectName(locale, name))].join(" ");
}
export function localeName(
  value: Locale,
  displayLocale: Locale = value,
): string {
  return (
    new Intl.DisplayNames(displayLocale, { type: "language" }).of(value) ??
    value
  );
}
