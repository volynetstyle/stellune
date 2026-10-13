import { onRequest } from './index';

type ENV = { ASSETS: { fetch(request: Request): Promise<Response> } };

// Pages advanced mode delegates static assets through the ASSETS binding.
export default {
  fetch(request: Request, env: ENV) {
    return onRequest({ request, next: () => env.ASSETS.fetch(request) });
  },
};
