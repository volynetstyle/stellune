import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../src/data/localization/catalog.ts';
import {
  isLocale,
  negotiateLocale,
  objectName,
  requestLocale,
  translate,
} from '../src/data/localization/locale.ts';
import { localizeDocument } from '../src/app/i18n/document.ts';

test('language negotiation respects URL, cookie and weighted browser preferences', () => {
  assert.equal(negotiateLocale(['de-DE', 'uk-UA', 'en-US']), 'uk');
  assert.equal(negotiateLocale(['ru-RU']), 'en');
  assert.equal(isLocale('ru'), false);
  assert.equal(negotiateLocale(['invalid_tag']), 'en');
  const headers = {
    'accept-language': 'uk-UA;q=0.2,en-US;q=0.9',
    cookie: 'other=1; stellune-language=uk',
  };
  assert.equal(requestLocale(new Request('https://example.com/?lang=en', { headers })), 'en');
  assert.equal(requestLocale(new Request('https://example.com/', { headers })), 'uk');
  assert.equal(
    requestLocale(
      new Request('https://example.com/', { headers: { 'accept-language': 'uk;q=0,en;q=0.8' } }),
    ),
    'en',
  );
  assert.equal(
    requestLocale(
      new Request('https://example.com/?lang=ru', {
        headers: { 'accept-language': 'ru-RU,uk;q=0.8' },
      }),
    ),
    'uk',
  );
});
test('catalogs are complete, parameterized messages and object names are localized', () => {
  for (const [source, entry] of Object.entries(catalog)) {
    assert.equal(entry.en, source);
    assert.ok(entry.uk.trim(), `Missing Ukrainian translation: ${source}`);
    assert.equal(/[ыЫэЭёЁъЪ]/u.test(entry.uk), false);
  }
  assert.equal(objectName('uk', 'Moon'), 'Місяць');
  assert.equal(objectName('uk', 'Sirius'), 'Сіріус');
  assert.equal(translate('uk', '{percent} illuminated', { percent: '50%' }), 'Освітлено 50% диска');
});
test('localized HTML uses valid language, metadata and manifest links', () => {
  const html =
    '<html lang="en"><title>Title</title><meta name="description" content="old" /><link rel="manifest" href="/manifest.webmanifest" /><link rel="canonical" href="https://example.com/" />';
  const result = localizeDocument(html, 'uk');
  assert.ok(result.includes('<html lang="uk" dir="ltr">'));
  assert.ok(result.includes('/manifests/uk.webmanifest'));
  assert.ok(result.includes('https://stellune.pages.dev/?lang=uk'));
  assert.ok(result.includes('інтерактивний планетарій'));
});
