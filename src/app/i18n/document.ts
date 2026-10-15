import { translate, type Locale } from '../../data/localization/locale.ts';

export const PAGE_TITLE = 'Stellune — interactive planetarium and star map';
export const PAGE_DESCRIPTION =
  'Explore the night sky: find stars and planets, change your observing time and location, and see how the atmosphere shapes celestial objects.';
const escapeAttribute = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Localize the document as well as the SSR component tree, without shared mutable locale state. */
export function localizeDocument(html: string, locale: Locale): string {
  const title = escapeAttribute(translate(locale, PAGE_TITLE));
  const description = escapeAttribute(translate(locale, PAGE_DESCRIPTION));
  return html
    .replace(
      /(<meta\s+property="og:url"\s+content=")[^"]*("\s*\/>)/,
      `$1https://stellune.pages.dev/?lang=${locale}$2`,
    )
    .replace(/<html\s+lang="[^"]*"[^>]*>/, `<html lang="${locale}" dir="ltr">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(
      /(<meta\s+(?:name|property)="(?:description|og:description|twitter:description)"\s+content=")[^"]*("\s*\/>)/g,
      `$1${description}$2`,
    )
    .replace(
      /(<meta\s+(?:name|property)="(?:og:title|twitter:title)"\s+content=")[^"]*("\s*\/>)/g,
      `$1${title}$2`,
    )
    .replace(
      /(<meta\s+property="og:locale"\s+content=")[^"]*("\s*\/>)/,
      `$1${locale === 'uk' ? 'uk_UA' : 'en_US'}$2`,
    )
    .replace(
      /(<link\s+rel="manifest"\s+href=")[^"]*("\s*\/>)/,
      `$1/manifests/${locale}.webmanifest$2`,
    )
    .replace(
      /(<link\s+rel="canonical"\s+href=")[^"]*("\s*\/>)/,
      `$1https://stellune.pages.dev/?lang=${locale}$2`,
    );
}
