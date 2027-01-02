// The report: gates and ends as PROTOCOL.md has them. report.mts <folder of the parts> <folder of the report>
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { median, MINUTE, quantile } from './lib.mts';
import type { Event } from './measure.mts';

const [, , from, to] = process.argv;
const read = (name: string) => JSON.parse(readFileSync(`${from}/${name}`, 'utf8'));
const events = readdirSync(from!)
  .filter((f) => f.startsWith('part-'))
  .flatMap((f) => read(f) as Event[]);
const outside = read('outside.json') as {
  against: { name: string; latitude: number; date: string; horizon: string; of: string; minutes?: number }[];
  edmonton: { azimuth: number; land: number }[];
  edmontonCard: { horizon: number; refractionAtLevel: number };
  polar: { name: string; metres: number; card?: string; tape?: string; level?: string }[];
};
const RULES = ['card', 'tape', 'picture', 'level'] as const;
type Rule = (typeof RULES)[number];
const EDGES = [0, 50, 200, 500, 1500, Infinity],
  CLASSES = ['0–50 m', '50–200 m', '200–500 m', '500–1500 m', 'over 1500 m'];
/** How much longer the day is by a rule than over the land, minutes: early in the morning and late in the evening alike. */
const longer = (e: Event, rule: Rule, than: Rule | 'land' = 'land') => {
  const [a, b] = [e[rule], e[than]];
  return a === undefined || b === undefined ? undefined : ((e.of === 'rise' ? b - a : a - b) / MINUTE);
};
const numbers = (x: (number | undefined)[]) => x.filter((v): v is number => v !== undefined && !Number.isNaN(v));
const f = (x: number, digits = 1) => (Number.isFinite(x) ? x.toFixed(digits).replace('-', '−') : '–');

/** Each place once: the median size of its errors. */
function places(of: Event[]) {
  const by = new Map<string, Event[]>();
  for (const e of of) by.set(e.place, [...(by.get(e.place) ?? []), e]);
  return [...by].map(([name, all]) => {
    const size = (rule: Rule) => median(numbers(all.map((e) => longer(e, rule))).map(Math.abs));
    return { name, ground: all[0]!.ground, card: size('card'), level: size('level') };
  }).filter((p) => Number.isFinite(p.card) && Number.isFinite(p.level));
}
let seed = 20270102;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
function paired(of: ReturnType<typeof places>) {
  const d = of.map((p) => p.card - p.level),
    drawn = Array.from({ length: 4000 }, () => median(d.map(() => d[Math.floor(random() * d.length)]!)));
  return [median(d), quantile(drawn, 0.025), quantile(drawn, 0.975)] as const;
}
const out: string[] = [],
  say = (...lines: string[]) => out.push(...lines);

const towns = events.filter((e) => !e.summit),
  summits = events.filter((e) => e.summit),
  classOf = (e: Event) => EDGES.findLastIndex((edge) => e.ground >= edge);

// G1
const g1 = (['TVH', 'GEO'] as const).map((horizon) => {
  const all = outside.against.filter((a) => a.horizon === horizon),
    m = numbers(all.map((a) => a.minutes)),
    low = numbers(all.filter((a) => Math.abs(a.latitude) <= 60).map((a) => a.minutes)).map(Math.abs);
  return { horizon, n: m.length, missing: all.length - m.length, middle: median(m), largest: Math.max(...low),
    holds: Math.abs(median(m)) <= 1 && Math.max(...low) <= 2 && m.length > 0.9 * all.length };
});
const g1Holds = g1.every((g) => g.holds);
// G2
const lands = outside.edmonton.map((e) => e.land),
  [lowest, highest] = [Math.min(...lands), Math.max(...lands)],
  g2Holds = lowest >= -0.4 && highest <= 0.45;
// D1
const d1 = CLASSES.map((name, c) => {
  const of = places(towns.filter((e) => classOf(e) === c)),
    [middle, low, high] = paired(of);
  return { name, n: of.length, card: median(of.map((p) => p.card)), level: median(of.map((p) => p.level)), middle, low, high, holds: low > 0 };
});
const d1Holds = d1.slice(1).every((d) => d.holds);
const failed = [!g1Holds && 'G1', !g2Holds && 'G2', !d1Holds && 'D1'].filter(Boolean);

say('# When the Sun rises and sets around the Earth: what was found', '',
  `Written by \`report.mts\` by the rules of [PROTOCOL.md](../PROTOCOL.md). ${new Set(towns.map((e) => e.place)).size} towns, ${new Set(summits.map((e) => e.place)).size} summits, ${events.length} events.`, '',
  `**End: ${failed.length ? `it is not shown that the card's horizon is wrong for towns (${failed.join(', ')} failed)` : "the card's horizon is wrong for towns"}.**`, '',
  '## Against the land', '',
  'By how many minutes a rule makes the day longer at one end than the land does: median, and the middle 80 % of events.', '',
  `| Height | ${RULES.map((r) => r.toUpperCase()).join(' | ')} |`, '|---|---|---|---|---|');
for (const [c, name] of [...CLASSES.entries(), [-1, 'summits'] as const]) {
  const of = c < 0 ? summits : towns.filter((e) => classOf(e) === c);
  say(`| ${name} | ${RULES.map((r) => { const m = numbers(of.map((e) => longer(e, r))); return `${f(median(m))} (${f(quantile(m, 0.1))} … ${f(quantile(m, 0.9))})`; }).join(' | ')} |`);
}
const hidden = events.filter((e) => e.card !== undefined && e.land === undefined).length;
say('', `${events.filter((e) => e.card === undefined).length} events do not take place by the card (polar day or night); in ${hidden} the land hides the Sun for ten hours or more.`, '',
  '## D1: which is nearer, place by place', '', '| Height | Places | CARD off by | LEVEL off by | CARD − LEVEL, 95 % | Holds |', '|---|---|---|---|---|---|');
for (const d of d1) say(`| ${d.name} | ${d.n} | ${f(d.card)} min | ${f(d.level)} min | ${f(d.middle)} (${f(d.low)} … ${f(d.high)}) | ${d.holds ? 'yes' : 'no'} |`);
say('', '## D2: summits', '', '| Summit | Ground, m | CARD off by | LEVEL off by |', '|---|---|---|---|');
for (const p of places(summits)) say(`| ${p.name} | ${f(p.ground, 0)} | ${f(p.card)} min | ${f(p.level)} min |`);
say('', '## D3: the program against itself', '', '| Height | CARD − TAPE, median | over a minute apart | CARD − PICTURE, median |', '|---|---|---|---|');
for (const [c, name] of CLASSES.entries()) {
  const of = towns.filter((e) => classOf(e) === c),
    t = numbers(of.map((e) => longer(e, 'card', 'tape'))), p = numbers(of.map((e) => longer(e, 'card', 'picture')));
  say(`| ${name} | ${f(median(t))} min | ${f((100 * t.filter((x) => Math.abs(x) > 1).length) / t.length, 0)} % | ${f(median(p))} min |`);
}
say('', '## Gates', '', '| | Result | Holds |', '|---|---|---|');
for (const g of g1) say(`| G1 ${g.horizon} | ours − Horizons: median ${f(g.middle, 2)} min, largest ${f(g.largest, 2)} min up to 60°, ${g.n} events, ${g.missing} missing | ${g.holds ? 'yes' : 'no'} |`);
say(`| G2 Edmonton | skyline from heights ${f(lowest, 2)}° to ${f(highest, 2)}°, median ${f(median(lands), 2)}°; by theodolite −0.25° to 0.33°; the card's horizon there ${f(outside.edmontonCard.horizon, 2)}° | ${g2Holds ? 'yes' : 'no'} |`);
say('', '## What the weather leaves', '', `Refraction at a level horizon by the program, at 704 m: ${f(outside.edmontonCard.refractionAtLevel, 3)}°. Observed: 0.669° in Edmonton, 0.563° over the sea.`, '',
  'The scatter of 0.175° of a single day in minutes, at the towns measured:', '', '| Latitude | median | nine of ten under |', '|---|---|---|');
for (const [a, b] of [[0, 23.5], [23.5, 45], [45, 60], [60, 72]] as const) {
  const m = numbers(towns.filter((e) => Math.abs(e.latitude) >= a && Math.abs(e.latitude) < b && e.rate).map((e) => 0.175 / e.rate!));
  say(`| ${a}–${b}° | ± ${f(median(m))} min | ± ${f(quantile(m, 0.9))} min |`);
}
say('', '## After the polar night', '', 'The first Sun, UTC, for a level horizon without mountains.', '', '| Place | Height, m | CARD | −50′ | LEVEL |', '|---|---|---|---|---|');
for (const p of outside.polar) say(`| ${p.name} | ${p.metres} | ${p.card ?? '–'} | ${p.tape ?? '–'} | ${p.level ?? '–'} |`);
say('', '## The towns where the card is furthest off', '', '| Town | Ground, m | CARD off by | LEVEL off by |', '|---|---|---|---|');
for (const p of places(towns).sort((a, b) => b.card - b.level - (a.card - a.level)).slice(0, 12)) say(`| ${p.name} | ${f(p.ground, 0)} | ${f(p.card)} min | ${f(p.level)} min |`);
say('');
mkdirSync(to!, { recursive: true });
writeFileSync(`${to}/REPORT.md`, out.join('\n'));
const time = (t?: number) => (t === undefined ? '' : new Date(t).toISOString().slice(0, 19) + 'Z');
writeFileSync(`${to}/events.csv`, ['place,summit,latitude,ground_m,date,event,card,tape,picture,level,land,deg_per_min',
  ...events.map((e) => [`"${e.place}"`, e.summit, e.latitude, e.ground.toFixed(0), e.date, e.of, ...[e.card, e.tape, e.picture, e.level, e.land].map(time), e.rate?.toFixed(4) ?? ''].join(','))].join('\n') + '\n');
writeFileSync(`${to}/horizons.json`, JSON.stringify(outside, null, 1) + '\n');
