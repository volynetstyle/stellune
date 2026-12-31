import { expect, test } from 'vitest';
import { agent, columns, LONGEST, NUMBERS, SERVER_WORDS, WORDS } from '../src/services/visit.ts';
import { onRequest } from '../functions/t.ts';

const visit = { kind: 'visit', outcome: 'ready', weight: 20, ready: 2300 };

test('the columns keep their numbers: three months of rows are read by them', () => {
  expect([...WORDS, ...SERVER_WORDS].join()).toBe(
    'kind,outcome,detail,release,vendor,architecture,textures,pointer,network,installed,browser,system,country,colo',
  );
  expect(Object.keys(NUMBERS).join()).toBe('weight,ready,seen,median,slow,moved,pixels,ratio,answered');
});

test('what is no visit is not kept, and the rest is cut to size', () => {
  for (const no of [
    null,
    1,
    'visit',
    [],
    {},
    { kind: 'other', weight: 1 },
    { kind: 'visit' },
    { ...visit, weight: -1 },
  ])
    expect(columns(no)).toBeUndefined();
  const { blobs, doubles } = columns({ ...visit, detail: 'x\n'.repeat(500), seen: 1e99, median: NaN, lat: 50.45 })!;
  expect(blobs[2]).toBe('x'.repeat(LONGEST));
  expect(doubles).toEqual([20, 2300, NUMBERS.seen, 0, 0, 0, 0, 0, 0]);
  expect(JSON.stringify([blobs, doubles])).not.toContain('50.45');
});

test('a browser is known by name and main version only', () => {
  const chrome =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.1.2 Safari/537.36';
  expect(agent(chrome)).toEqual(['Chrome 150', 'Windows']);
  expect(agent(chrome + ' Edg/150.0.9')).toEqual(['Edge 150', 'Windows']);
  expect(
    agent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    ),
  ).toEqual(['Safari 26', 'iOS']);
  expect(agent('')).toEqual(['other', 'other']);
});

test('the server takes visits of its own pages and nothing else', async () => {
  const kept: { indexes: string[]; blobs: string[]; doubles: number[] }[] = [];
  const env = { VISITS: { writeDataPoint: (point: (typeof kept)[number]) => void kept.push(point) } };
  const ask = async (body: string | undefined, headers: Record<string, string> = {}, method = 'POST') => {
    const request = new Request('https://stellune.pages.dev/t', { method, body });
    const all = new Headers({
      Origin: 'https://stellune.pages.dev',
      'Content-Length': String(body?.length ?? 0),
      ...headers,
    });
    return (await onRequest({ request: proxy(request, all), env })).status;
  };
  // Node's Request drops the headers that a browser sets itself.
  const proxy = (request: Request, headers: Headers) =>
    ({
      method: request.method,
      url: request.url,
      headers,
      text: () => request.text(),
      cf: { country: 'UA', colo: 'WAW' },
    }) as unknown as Request;
  expect(await ask(undefined, {}, 'GET')).toBe(405);
  expect(await ask(JSON.stringify(visit), { Origin: 'https://elsewhere.example' })).toBe(403);
  expect(await ask('x'.repeat(5000))).toBe(413);
  expect(await ask('{')).toBe(400);
  expect(kept).toEqual([]);
  expect(await ask(JSON.stringify(visit))).toBe(204);
  expect(kept).toHaveLength(1);
  expect(kept[0]!.indexes).toEqual(['visit']);
  expect(kept[0]!.blobs).toHaveLength(WORDS.length + SERVER_WORDS.length);
  expect(kept[0]!.blobs.slice(-2)).toEqual(['UA', 'WAW']);
});
