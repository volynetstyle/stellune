import { onRequest } from './handle.ts';

// ASSETS is an implicit Pages binding, absent from `wrangler types` for this Pages config.
// Keep its boundary limited to the standard fetch contract documented for advanced mode.
interface PagesAssets {
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  fetch(request: Request, env: PagesAssets): Promise<Response> {
    if (new URL(request.url).pathname !== '/') return env.ASSETS.fetch(request);
    return onRequest({ request, next: () => env.ASSETS.fetch(request) });
  },
};
