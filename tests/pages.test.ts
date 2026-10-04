import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "../functions/index.ts";

test("Pages serves the generated locale asset and preserves its validators", async () => {
  let fetched: Request | undefined;
  const response = await onRequest({
    request: new Request("https://stellune.pages.dev/?lang=uk", {
      headers: { "accept-language": "en-US", "if-none-match": '"build"' },
    }),
    next: async () => { throw new Error("Should serve the generated asset"); },
    env: { ASSETS: { fetch: async (request) => {
      fetched = request;
      return new Response("generated HTML", {
        headers: { "content-type": "text/html", etag: '"build"', "x-robots-tag": "noindex, nofollow" },
      });
    } } },
  });
  assert.equal(fetched?.url, "https://stellune.pages.dev/page-uk");
  assert.equal(fetched?.headers.get("if-none-match"), '"build"');
  assert.equal(await response.text(), "generated HTML");
  assert.equal(response.headers.get("content-language"), "uk");
  assert.equal(response.headers.get("etag"), '"build"');
  assert.equal(response.headers.get("vary"), "Accept-Language, Cookie");
  assert.equal(response.headers.get("x-robots-tag"), null);
});

test("Pages preserves HEAD and prevents indexing preview deployments", async () => {
  const response = await onRequest({
    request: new Request("https://preview.stellune.pages.dev/", {
      method: "HEAD", headers: { cookie: "stellune-language=uk" },
    }),
    next: async () => { throw new Error("Unexpected fallback"); },
    env: { ASSETS: { fetch: async (request) => {
      assert.equal(request.method, "HEAD");
      assert.equal(new URL(request.url).pathname, "/page-uk");
      return new Response(null);
    } } },
  });
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("Pages passes non-document methods through", async () => {
  const response = await onRequest({
    request: new Request("https://stellune.pages.dev/", { method: "POST" }),
    next: async () => new Response("fallback", { status: 405 }),
    env: { ASSETS: { fetch: async () => { throw new Error("Unexpected asset request"); } } },
  });
  assert.equal(response.status, 405);
});

test("conditional responses retain language and indexing headers", async () => {
  const response = await onRequest({
    request: new Request("https://stellune.pages.dev/?lang=en"),
    next: async () => { throw new Error("Unexpected fallback"); },
    env: { ASSETS: { fetch: async () => new Response(null, {
      status: 304, headers: { etag: '"build"', "x-robots-tag": "noindex, nofollow" },
    }) } },
  });
  assert.equal(response.status, 304);
  assert.equal(response.headers.get("content-language"), "en");
  assert.equal(response.headers.get("vary"), "Accept-Language, Cookie");
  assert.equal(response.headers.get("x-robots-tag"), null);
});
