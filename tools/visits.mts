// What the measured visits say (src/services/visit.ts), from Workers Analytics Engine.
//   pnpm visits [days]        with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_TOKEN in the environment or in .env
// The token needs Account / Account Analytics / Read and nothing else.
import { NUMBERS, SERVER_WORDS, WORDS } from '../src/services/visit.ts';

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_ANALYTICS_TOKEN: token } = process.env;
if (!account || !token) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_TOKEN');
const days = Number(process.argv[2] ?? 7);
if (!Number.isInteger(days) || days < 1 || days > 92) throw new Error('Days: 1 to 92');

const names: Record<string, string> = {};
[...WORDS, ...SERVER_WORDS].forEach((name, i) => (names[name] = `blob${i + 1}`));
Object.keys(NUMBERS).forEach((name, i) => (names[name] = `double${i + 1}`));
/** `{name}` is the column of that name. A row stands for `weight` visits, and for as many again as the engine has left out. */
const N = '_sample_interval * {weight}';
const quantile = (q: number, name: string, most = '0') =>
  `round(quantileExactWeighted(${q})({${name}}, toUInt32(${N})), ${most})`;
const speed = `${quantile(0.5, 'ready')} AS ready_p50, ${quantile(0.75, 'ready')} AS ready_p75, ${quantile(0.95, 'ready')} AS ready_p95`;
const by = (what: string, where: string, more: string) =>
  `SELECT ${what}, sum(${N}) AS visits, ${more} FROM stellune_visits WHERE ${where} GROUP BY ${what
    .split(', ')
    .map((x) => x.split(' AS ')[1])
    .join(', ')} ORDER BY visits DESC LIMIT 20`;
const visit = `{kind} = 'visit'`,
  ready = `${visit} AND {outcome} = 'ready'`;

const questions: Record<string, string> = {
  'How visits end': by('{outcome} AS outcome, {detail} AS detail', visit, `${quantile(0.5, 'seen')} AS seen_s`),
  'Until the sky is ready, ms': by('{installed} AS installed, {network} AS network', ready, speed),
  'By graphics processor': by('{vendor} AS vendor, {architecture} AS architecture', ready, speed),
  'In motion, ms between pictures': by(
    '{vendor} AS vendor, {architecture} AS architecture, {pointer} AS pointer',
    `${ready} AND {median} > 0`,
    `${quantile(0.5, 'median', '1')} AS median, ${quantile(0.75, 'slow', '1')} AS slow_p75, ${quantile(0.5, 'pixels', '1')} AS megapixels`,
  ),
  'By browser': by('{browser} AS browser, {system} AS system', visit, speed),
  'By country': by(
    '{country} AS country, {colo} AS colo',
    ready,
    `${quantile(0.5, 'answered')} AS answered_p50, ${speed}`,
  ),
  'By release': by('{release} AS release, {outcome} AS outcome', visit, speed),
  'The graphics processor stopped': by(
    '{vendor} AS vendor, {architecture} AS architecture, {outcome} AS reason, {detail} AS during, {system} AS system',
    `{kind} = 'loss'`,
    `${quantile(0.5, 'ready')} AS after_ready_ms`,
  ),
};

for (const [title, question] of Object.entries(questions)) {
  const query = question
    .replace(' WHERE ', ` WHERE timestamp > NOW() - INTERVAL '${days}' DAY AND `)
    .replace(/\{([\w ]+)\}/g, (_, name: string) => names[name] ?? `unknown_${name}`);
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: query + ' FORMAT JSON',
  });
  if (!response.ok) throw new Error(`${title}: ${response.status} ${(await response.text()).slice(0, 500)}`);
  const { data } = (await response.json()) as { data: Record<string, unknown>[] };
  console.log(`\n${title}, ${days} days`);
  if (data.length) console.table(data);
  else console.log('  nothing yet');
}
