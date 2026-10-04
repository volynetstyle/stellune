import { requestLocale } from "../src/i18n/negotiation.ts";

interface PagesRequestContext {
  request: Request;
  next(): Promise<Response>;
  env: { ASSETS: { fetch(request: Request): Promise<Response> } };
}

export async function onRequest(
  context: PagesRequestContext,
): Promise<Response> {
  if (context.request.method !== "GET" && context.request.method !== "HEAD")
    return context.next();
  const locale = requestLocale(context.request);
  const url = new URL(context.request.url);
  // Use the extensionless path to avoid Pages' .html canonical redirects.
  url.pathname = `/page-${locale}`;
  url.search = "";
  const assetResponse = await context.env.ASSETS.fetch(
    new Request(url, context.request),
  );
  if (!assetResponse.ok && assetResponse.status !== 304) return assetResponse;
  const headers = new Headers(assetResponse.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "private, no-cache");
  headers.set("content-language", locale);
  headers.set("vary", "Accept-Language, Cookie");
  if (new URL(context.request.url).hostname !== "stellune.pages.dev") {
    headers.set("x-robots-tag", "noindex, nofollow");
  } else {
    headers.delete("x-robots-tag");
  }
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}
