import { renderPage } from "../src/server/render";
import { serializeInitialState } from "../src/initialState";

interface PagesRequestContext {
  request: Request;
  next(): Promise<Response>;
}

const APP_MARKER = "<!--stellune-app-->";
const STATE_MARKER = "<!--stellune-state-->";

export async function onRequest(context: PagesRequestContext): Promise<Response> {
  if (context.request.method !== "GET") return context.next();

  const assetResponse = await context.next();
  if (!assetResponse.headers.get("content-type")?.includes("text/html")) {
    return assetResponse;
  }

  const template = await assetResponse.clone().text();
  if (!template.includes(APP_MARKER) || !template.includes(STATE_MARKER)) {
    return assetResponse;
  }

  const { appHtml, state } = renderPage();
  const html = template
    .replace(APP_MARKER, appHtml)
    .replace(STATE_MARKER, serializeInitialState(state));
  const headers = new Headers(assetResponse.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "private, no-store");
  if (new URL(context.request.url).hostname !== "stellune.pages.dev") {
    headers.set("x-robots-tag", "noindex, nofollow");
  } else {
    headers.delete("x-robots-tag");
  }
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("etag");
  headers.delete("last-modified");

  return new Response(html, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}
