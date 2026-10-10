import { renderDocument } from '../src/server/render';
import { APP_MARKER, STATE_MARKER } from '../src/server/template';
import { createInitialState } from '../src/initialState';
import { requestLocale } from '../src/app/i18n/locale';

interface PagesRequestContext {
  request: Request;
  next(): Promise<Response>;
}

export async function onRequest(context: PagesRequestContext): Promise<Response> {
  if (context.request.method !== 'GET') return context.next();

  const assetResponse = await context.next();
  if (!assetResponse.headers.get('content-type')?.includes('text/html')) {
    return assetResponse;
  }

  const template = await assetResponse.clone().text();
  if (!template.includes(APP_MARKER) || !template.includes(STATE_MARKER)) {
    return assetResponse;
  }

  const locale = requestLocale(context.request);
  const html = renderDocument(template, createInitialState(new Date(), locale));
  const headers = new Headers(assetResponse.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'private, no-store');
  headers.set('content-language', locale);
  headers.set('vary', 'Accept-Language, Cookie');
  if (new URL(context.request.url).hostname !== 'stellune.pages.dev') {
    headers.set('x-robots-tag', 'noindex, nofollow');
  } else {
    headers.delete('x-robots-tag');
  }
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('etag');
  headers.delete('last-modified');

  return new Response(html, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}
