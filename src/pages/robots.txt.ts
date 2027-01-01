import type { APIRoute } from 'astro';

/** Every reader is welcome, those that answer questions among them. */
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL('sitemap.xml', site).href}\n`);
