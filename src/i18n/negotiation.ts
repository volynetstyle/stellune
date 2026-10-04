export const LOCALES = ["uk", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_KEY = "stellune:language:v1";
export const LOCALE_COOKIE = "stellune-language";
export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" && (LOCALES as readonly string[]).includes(value)
  );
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
  const query = new URL(request.url).searchParams.get("lang");
  if (isLocale(query)) return query;
  const saved = request.headers
    .get("cookie")
    ?.split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);
  if (isLocale(saved)) return saved;
  const preferences = (request.headers.get("accept-language") ?? "")
    .split(",")
    .map((entry, index) => {
      const [tag, ...parameters] = entry.trim().split(";");
      const quality = parameters.find((value) => value.trim().startsWith("q="));
      return {
        tag: tag ?? "",
        quality: quality ? Number(quality.trim().slice(2)) : 1,
        index,
      };
    })
    .filter((value) => value.quality > 0 && value.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  return negotiateLocale(preferences.map((value) => value.tag));
}

