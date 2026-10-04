import type { AppModel } from "../app/model";
import {
  isLocale,
  LOCALE_COOKIE,
  LOCALE_KEY,
  negotiateLocale,
  translate,
} from "./locale.ts";

export function connectBrowserLocale(model: AppModel) {
  const detect = () => {
    const query = new URL(location.href).searchParams.get("lang");
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(LOCALE_KEY);
    } catch {
      /* Private browsing still supports in-memory selection. */
    }
    model.i18n.setPreference(isLocale(query) ? query : isLocale(saved) ? saved : "auto");
    model.i18n.setLocale(
      isLocale(query)
        ? query
        : isLocale(saved)
          ? saved
          : negotiateLocale(navigator.languages),
    );
  };
  detect();
  const onLanguage = () => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(LOCALE_KEY);
    } catch {
      /* No storage. */
    }
    if (!isLocale(saved) && !isLocale(new URL(location.href).searchParams.get("lang")))
      model.i18n.setLocale(negotiateLocale(navigator.languages));
  };
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === LOCALE_KEY &&
      !isLocale(new URL(location.href).searchParams.get("lang"))
    ) {
      model.i18n.setPreference(isLocale(event.newValue) ? event.newValue : "auto");
      model.i18n.setLocale(
        isLocale(event.newValue)
          ? event.newValue
          : negotiateLocale(navigator.languages),
      );
    }
  };
  window.addEventListener("languagechange", onLanguage);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("languagechange", onLanguage);
    window.removeEventListener("storage", onStorage);
  };
}

export function syncDocumentLocale(model: AppModel) {
  const locale = model.i18n.locale();
  document.documentElement.lang = locale;
  document.documentElement.dir = "ltr";
  const title = translate(
    locale,
    "Stellune — interactive planetarium and star map",
  );
  const description = translate(
    locale,
    "Explore the night sky: find stars and planets, change your observing time and location, and see how the atmosphere shapes celestial objects.",
  );
  document.title = title;
  document.querySelector('link[rel="canonical"]')?.setAttribute("href", `https://stellune.pages.dev/?lang=${locale}`);
  document.querySelector('meta[property="og:url"]')?.setAttribute("content", `https://stellune.pages.dev/?lang=${locale}`);
  for (const [selector, value] of [
    ['meta[name="description"]', description],
    ['meta[property="og:title"]', title],
    ['meta[property="og:description"]', description],
    ['meta[name="twitter:title"]', title],
    ['meta[name="twitter:description"]', description],
    [
      'meta[property="og:locale"]',
      { uk: "uk_UA", en: "en_US" }[locale],
    ],
  ])
    document.querySelector(selector!)?.setAttribute("content", value!);
  document
    .querySelector('link[rel="manifest"]')
    ?.setAttribute("href", `/manifests/${locale}.webmanifest`);
}

export function chooseBrowserLocale(model: AppModel, value: string) {
  const locale = isLocale(value) ? value : negotiateLocale(navigator.languages);
  try {
    if (isLocale(value)) localStorage.setItem(LOCALE_KEY, value);
    else localStorage.removeItem(LOCALE_KEY);
  } catch {
    /* Language selection still works without writable storage. */
  }
  document.cookie = `${LOCALE_COOKIE}=${isLocale(value) ? value : ""}; Path=/; Max-Age=${isLocale(value) ? 31536000 : 0}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  const url = new URL(location.href);
  if (isLocale(value)) url.searchParams.set("lang", value);
  else url.searchParams.delete("lang");
  history.replaceState(history.state, "", url);
  model.i18n.setPreference(isLocale(value) ? value : "auto");
  model.i18n.setLocale(locale);
}
