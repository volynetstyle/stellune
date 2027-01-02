// D1 once more without the ground near the eye (PROTOCOL.md, notes after the first result). near.mts <places> <part> <parts> <to>, or near.mts report <folder> <to>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Place } from './plan.mts';
import { crossings, DATES, groundAt, LEVEL_DIP, median, MINUTE, noonOf, overLand, prepare, quantile, skylines, sunAt } from './lib.mts';

/** From how far on the land counts, m, and the eye over the ground, m. */
const WAYS = [[300, 1.7], [1000, 1.7], [2000, 1.7], [5000, 1.7], [2000, 10]] as const;
const EDGES = [0, 50, 200, 500, 1500, Infinity],
  CLASSES = ['0–50 m', '50–200 m', '200–500 m', '500–1500 m', 'over 1500 m'];
interface Row {
  place: string;
  ground: number;
  /** By way: how much longer the day is by CARD and by LEVEL than over the land, minutes. */
  card: (number | null)[];
  level: (number | null)[];
}
const [, , first, second, third, fourth] = process.argv;
if (first !== 'report') {
  const queue = (JSON.parse(readFileSync(first!, 'utf8')) as Place[]).filter((p) => !p.summit).filter((_, i) => i % Number(third) === Number(second)),
    rows: Row[] = [];
  const one = async ({ name, latitude, longitude }: Place) => {
    const ground = await groundAt(latitude, longitude, 11),
      sun = sunAt({ latitude, longitude, height: ground }),
      bins = new Map<number, Promise<number[]>>();
    const land = (way: number) => async (azimuth: number) => {
      const bin = Math.round(azimuth * 2) / 2;
      let known = bins.get(bin);
      if (!known) bins.set(bin, (known = skylines(latitude, longitude, ground, bin, WAYS)));
      return (await known)[way]!;
    };
    for (const date of DATES) {
      const noon = noonOf(date, sun.site);
      await prepare(noon);
      const card = crossings(sun, noon, sun.cardHorizon),
        level = crossings(sun, noon, -LEVEL_DIP);
      for (const end of ['rise', 'set'] as const) {
        const [c, l] = [card[end], level[end]],
          way = end === 'rise' ? 1 : -1;
        if (c === undefined || l === undefined) continue;
        const over = await Promise.all(WAYS.map((_, i) => overLand(sun, land(i), c - way * 10 * MINUTE, way)));
        const off = (t: number) => over.map((o) => (o === undefined ? null : (way * (o - t)) / MINUTE));
        rows.push({ place: name, ground, card: off(c), level: off(l) });
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, async () => { for (let p = queue.shift(); p; p = queue.shift()) await one(p); }));
  writeFileSync(fourth!, JSON.stringify(rows));
} else {
  const rows = readdirSync(second!).filter((f) => f.startsWith('near-')).flatMap((f) => JSON.parse(readFileSync(`${second}/${f}`, 'utf8')) as Row[]);
  const f = (x: number, d = 1) => x.toFixed(d).replace('-', '−');
  let seed = 20270103;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  let stands = true;
  for (const [w, [from, eye]] of WAYS.entries()) {
    out.push('', `## Land from ${from / 1000} km on, eye at ${eye} m${w ? '' : ' (the first report)'}`, '',
      '| Height | Places | CARD off by | LEVEL off by | CARD − LEVEL, 95 % | CARD is the nearer one | LEVEL within 2 min |', '|---|---|---|---|---|---|---|');
    for (const [c, name] of CLASSES.entries()) {
      const of = rows.filter((r) => EDGES.findLastIndex((e) => r.ground >= e) === c && r.card[w] !== null && r.level[w] !== null),
        size = (rule: 'card' | 'level', rs: Row[]) => median(rs.map((r) => Math.abs(r[rule][w]!))),
        places = [...Map.groupBy(of, (r) => r.place).values()].map((rs) => [size('card', rs), size('level', rs)] as const),
        d = places.map(([a, b]) => a - b),
        drawn = Array.from({ length: 4000 }, () => median(d.map(() => d[Math.floor(random() * d.length)]!))),
        [low, high] = [quantile(drawn, 0.025), quantile(drawn, 0.975)],
        share = (test: (r: Row) => boolean) => f((100 * of.filter(test).length) / of.length, 0) + ' %';
      if (w && c && !(low > 0)) stands = false;
      out.push(`| ${name} | ${places.length} | ${f(median(places.map((p) => p[0])))} min | ${f(median(places.map((p) => p[1])))} min | ${f(median(d))} (${f(low)} … ${f(high)}) | ${share((r) => Math.abs(r.card[w]!) < Math.abs(r.level[w]!))} | ${share((r) => Math.abs(r.level[w]!) <= 2)} |`);
    }
  }
  writeFileSync(third!, ['# The same without the ground near the eye', '', 'Written by `near.mts` by the notes in [PROTOCOL.md](../PROTOCOL.md).', '',
    `**D1 ${stands ? 'stands' : 'does not stand, and the end of the first report is withdrawn'}.**`, ...out, ''].join('\n'));
}
