// POST /t: one measured visit (src/services/visit.ts) into Workers Analytics Engine. The only code that runs on the server
// (public/_routes.json); every other address is a file. The network address of the reader is not written anywhere.
import { agent, columns } from '../src/services/visit.ts';

interface Context {
  readonly request: Request & {
    readonly cf?: { readonly country?: string; readonly colo?: string };
  };
  readonly env: {
    /** Absent on the local server of wrangler. */
    readonly VISITS?: { writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void };
  };
}
/** Bytes. The longest that the page sends is under 1 kB. */
const LONGEST = 4096;
const answer = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

export async function onRequest({ request, env }: Context): Promise<Response> {
  if (request.method !== 'POST') return answer(405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return answer(403);
  if (!(Number(request.headers.get('Content-Length')) <= LONGEST)) return answer(413);
  const text = await request.text();
  if (text.length > LONGEST) return answer(413);
  let sent: ReturnType<typeof columns>;
  try {
    sent = columns(JSON.parse(text));
  } catch {
    /* It is none. */
  }
  if (!sent) return answer(400);
  const { country = '', colo = '' } = request.cf ?? {};
  env.VISITS?.writeDataPoint({
    // What is thinned out when there is too much of it: visits, and not the losses among them.
    indexes: [sent.blobs[0]!],
    blobs: [...sent.blobs, ...agent(request.headers.get('User-Agent') ?? ''), country, colo],
    doubles: sent.doubles,
  });
  return answer(204);
}
