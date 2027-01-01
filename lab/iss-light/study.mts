// The laws of PROTOCOL.md, how they are fitted, scored and chosen. Nothing here reads a file, so that selftest.mts can try it on
// passes that it has invented.
export type Three = readonly [number, number, number];
export interface Sample {
  pass: string;
  night: number;
  window: number;
  sample: 'training' | 'validation';
  second: 'training' | 'validation';
  picture: string;
  /** Radians. */
  phase: number;
  km: number;
  /** Degrees. */
  up: number;
  /** V at 1000 km. */
  m: number;
  sun: Three;
  eye: Three;
  year: number;
  moon: number;
}
export interface Law {
  key: string;
  name: string;
  /** Where the fit begins; none for a law that is taken as it is. */
  start: number[];
  at(p: readonly number[], x: Sample): number;
  free: number;
}
const RIGHT = Math.PI / 2;
const ball = (phase: number) => (Math.sin(phase) + (Math.PI - phase) * Math.cos(phase)) / Math.PI;
const more = (key: string, name: string, of: (x: Sample) => number): Law => ({
  key, name, start: [-0.7, 0.9, 0], free: 3, at: (p, x) => p[0]! + p[1]! * (x.phase - RIGHT) + p[2]! * of(x),
}); // prettier-ignore
const fixed = (key: string, name: string, at: (x: Sample) => number): Law => ({ key, name, start: [], free: 0, at: (_, x) => at(x) });
export const LAWS: Law[] = [
  { key: 'D', name: 'distance alone', start: [-0.7], free: 1, at: (p) => p[0]! },
  { key: 'P', name: 'line in phase', start: [-0.7, 0.9], free: 2, at: (p, x) => p[0]! + p[1]! * (x.phase - RIGHT) },
  { key: 'P2', name: 'parabola in phase', start: [-0.7, 0.9, 0], free: 3, at: (p, x) => p[0]! + p[1]! * (x.phase - RIGHT) + p[2]! * (x.phase - RIGHT) ** 2 },
  fixed('L05', 'line of 2005, as published', (x) => -1.9506 + 0.4215 * x.phase),
  fixed('S05', 'white ball with the level of 2005', (x) => -1.9506 + 0.4215 * RIGHT - 2.5 * Math.log10(ball(x.phase) / ball(RIGHT))),
  fixed('E6', 'the estimate on the card', (x) => -0.67 + 0.0153 * ((x.phase * 180) / Math.PI - 90)),
  more('G1', 'phase, Sun over the orbit’s plane', (x) => Math.abs(Math.asin(x.sun[1])) - 0.5),
  more('G2', 'phase, observer from straight down', (x) => Math.acos(Math.min(1, -x.eye[2])) - 0.9),
  more('G3', 'phase, observer from the flight', (x) => x.eye[0]),
  more('G4', 'phase, height in the sky', (x) => Math.sin((x.up * Math.PI) / 180) - 0.6),
  more('G5', 'phase, free power of the distance', (x) => Math.log10(x.km / 800)),
  more('G6', 'phase, year', (x) => (x.year - 2025) / 2),
  {
    key: 'B', name: 'ball, wings and box', start: [0.7, -0.3, -0.3, -0.3, -0.3], free: 5,
    at: (p, { phase, sun, eye }) => {
      let light = Math.exp(p[0]!) * ball(phase) + Math.exp(p[1]!) * Math.max(0, Math.cos(phase));
      for (let k = 0; k < 3; k++) light += Math.exp(p[2 + k]!) * Math.max(0, sun[k]! * eye[k]!);
      return -2.5 * Math.log10(light);
    },
  },
]; // prettier-ignore
export const law = (key: string) => LAWS.find((l) => l.key === key)!;

// ---- Small things ----
export const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
export const median = (v: readonly number[]) => {
  const s = [...v].sort((a, b) => a - b),
    n = s.length;
  return n ? (s[n >> 1]! + s[(n - 1) >> 1]!) / 2 : NaN;
};
export const sd = (v: readonly number[]) => {
  const m = mean(v);
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
};
export const quantile = (v: readonly number[], q: number) => {
  const s = [...v].sort((a, b) => a - b),
    k = q * (s.length - 1),
    i = Math.floor(k);
  return s.length ? s[i]! + (k - i) * ((s[i + 1] ?? s[i]!) - s[i]!) : NaN;
};
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function groups<T, K>(v: readonly T[], of: (x: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const x of v) {
    const k = of(x),
      g = map.get(k);
    if (g) g.push(x);
    else map.set(k, [x]);
  }
  return map;
}
function solve(A: number[][]) {
  const n = A.length,
    M = A.map((r) => [...r]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k]![i]!) > Math.abs(M[p]![i]!)) p = k;
    [M[i], M[p]] = [M[p]!, M[i]!];
    for (let k = 0; k < n; k++) {
      if (k === i || !M[i]![i]) continue;
      const f = M[k]![i]! / M[i]![i]!;
      for (let j = i; j <= n; j++) M[k]![j]! -= f * M[i]![j]!;
    }
  }
  return M.map((r, i) => (r[i] ? r[n]! / r[i]! : 0));
}

// ---- The fit ----
export interface Fit {
  law: Law;
  p: number[];
  /** Scatter between passes and within one, mag. */
  between: number;
  within: number;
}
/** Least squares with a shift of its own for each pass, of a variance that the data tell (Levenberg and Marquardt). */
export function fit(l: Law, samples: readonly Sample[]): Fit {
  const passes = [...groups(samples, (x) => x.pass).values()];
  let p = [...l.start],
    between = 0.25,
    within = 0.02;
  const n = p.length;
  /** What is left, each pass less a part of its mean. */
  const turned = (values: number[][]) =>
    values.flatMap((v) => {
      const k = 1 - Math.sqrt(within / (within + v.length * between)),
        m = k * mean(v);
      return v.map((x) => (x - m) / Math.sqrt(within));
    });
  const rest = (q: readonly number[]) => turned(passes.map((v) => v.map((x) => x.m - l.at(q, x))));
  const size = (v: number[]) => v.reduce((a, b) => a + b * b, 0);
  for (let round = 0; round < 6; round++) {
    let damp = 1e-3;
    for (let step = 0; n && step < 60; step++) {
      const r = rest(p),
        J = p.map((_, k) => {
          const h = 1e-4,
            q = [...p];
          q[k]! += h;
          return rest(q).map((v, i) => (r[i]! - v) / h);
        });
      const A = J.map((a, i) => [...J.map((b) => a.reduce((t, v, k) => t + v * b[k]!, 0)), a.reduce((t, v, k) => t + v * r[k]!, 0)].map((v, j) => (i === j ? v * (1 + damp) + 1e-6 : v)));
      const change = solve(A),
        q = p.map((v, k) => Math.max(-12, Math.min(12, v + Math.max(-2, Math.min(2, change[k]!))))),
        better = size(rest(q)) < size(r);
      if (better) p = q;
      damp = better ? damp / 5 : damp * 8;
      if (Math.max(...change.map(Math.abs)) < 1e-6 || damp > 1e9) break;
    }
    const left = passes.map((v) => v.map((x) => x.m - l.at(p, x))),
      means = left.map(mean),
      count = left.reduce((a, v) => a + v.length, 0);
    within = Math.max(1e-4, left.reduce((a, v, i) => a + v.reduce((t, x) => t + (x - means[i]!) ** 2, 0), 0) / Math.max(1, count - left.length));
    const about = n ? mean(means) : 0;
    between = Math.max(1e-4, means.reduce((a, m) => a + (m - about) ** 2, 0) / Math.max(1, means.length - 1) - within * mean(left.map((v) => 1 / v.length)));
  }
  return { law: l, p, between: Math.sqrt(between), within: Math.sqrt(within) };
}

// ---- What is told ----
export interface Told {
  kind: 'one width' | 'the residuals' | 'width by phase';
  /** How much the shares `q` lie over the law at this phase. */
  at(q: number, phase: number): number;
  crps(off: number, phase: number): number;
  text: string;
}
const erf = (x: number) => {
  // Abramowitz and Stegun 7.1.26, to 1.5e-7.
  const t = 1 / (1 + 0.3275911 * Math.abs(x)),
    y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
};
const normal = (x: number) => (1 + erf(x / Math.SQRT2)) / 2;
const inverse = (q: number) => {
  let lo = -8,
    hi = 8;
  for (let i = 0; i < 50; i++) if (normal((lo + hi) / 2) < q) lo = (lo + hi) / 2; else hi = (lo + hi) / 2; // prettier-ignore
  return (lo + hi) / 2;
};
const gaussCrps = (off: number, s: number) => {
  const z = off / s;
  return s * (z * (2 * normal(z) - 1) + 2 * (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) - 1 / Math.sqrt(Math.PI));
};
interface Off {
  x: Sample;
  off: number;
  /** Each pass weighs 1. */
  w: number;
}
const weigh = (v: readonly { x: Sample; off: number }[]): Off[] => {
  const n = new Map<string, number>();
  for (const { x } of v) n.set(x.pass, (n.get(x.pass) ?? 0) + 1);
  return v.map((o) => ({ ...o, w: 1 / n.get(o.x.pass)! }));
};
export function tell(kind: Told['kind'], off: readonly Off[]): Told {
  const W = off.reduce((a, o) => a + o.w, 0);
  if (kind === 'one width') {
    const s = Math.sqrt(off.reduce((a, o) => a + o.w * o.off ** 2, 0) / W);
    return { kind, at: (q) => s * inverse(q), crps: (o) => gaussCrps(o, s), text: `± ${s.toFixed(3)} mag` };
  }
  if (kind === 'width by phase') {
    let best = { score: Infinity, a: 0, b: 0 };
    for (let b = -2; b <= 2.001; b += 0.02) {
      const v = off.reduce((t, o) => t + o.w * o.off ** 2 * Math.exp(-2 * b * (o.x.phase - RIGHT)), 0) / W,
        score = Math.log(v) / 2 + off.reduce((t, o) => t + o.w * b * (o.x.phase - RIGHT), 0) / W;
      if (score < best.score) best = { score, a: Math.sqrt(v), b };
    }
    const width = (phase: number) => best.a * Math.exp(best.b * (phase - RIGHT));
    return { kind, at: (q, phase) => width(phase) * inverse(q), crps: (o, phase) => gaussCrps(o, width(phase)), text: `± ${best.a.toFixed(3)} · exp(${best.b.toFixed(2)} (φ − 90°)) mag` };
  }
  const sorted = [...off].sort((a, b) => a.off - b.off);
  let sum = 0,
    pairs = 0,
    before = 0;
  const until = sorted.map((o) => (sum += o.w / W));
  // E|X − X′| of a sorted sample.
  for (const o of sorted) {
    pairs += 2 * (o.w / W) * o.off * (2 * before + o.w / W - 1);
    before += o.w / W;
  }
  return {
    kind,
    at: (q) => sorted[Math.min(sorted.length - 1, until.findIndex((u) => u >= q - 1e-12) >= 0 ? until.findIndex((u) => u >= q - 1e-12) : sorted.length - 1)]!.off,
    crps: (o) => sorted.reduce((a, s) => a + (s.w / W) * Math.abs(s.off - o), 0) - pairs / 2,
    text: 'the weighted residuals of the training',
  };
}

// ---- Scores ----
export interface Score {
  passes: number;
  crps: number;
  rms: number;
  bias: number;
  biasFrom: number;
  biasTo: number;
  in68: number;
  in95: number;
  in68From: number;
  in68To: number;
}
/** The mean for a pass, and that of passes when nights are drawn with replacement. */
function drawn(per: readonly { night: number; value: number }[], seed: number, rounds = 4000) {
  const nights = [...groups(per, (q) => q.night).values()].map((v) => ({ sum: v.reduce((a, q) => a + q.value, 0), n: v.length })),
    roll = random(seed),
    out: number[] = [];
  for (let k = 0; nights.length && k < rounds; k++) {
    let sum = 0,
      n = 0;
    for (let i = 0; i < nights.length; i++) {
      const q = nights[Math.floor(roll() * nights.length)]!;
      sum += q.sum;
      n += q.n;
    }
    out.push(sum / n);
  }
  return [quantile(out, 0.025), quantile(out, 0.975)] as const;
}
const perPass = (off: readonly Off[], of: (o: Off) => number) =>
  [...groups(off, (o) => o.x.pass)].map(([pass, v]) => ({ pass, night: v[0]!.x.night, window: v[0]!.x.window, value: mean(v.map(of)) }));
export function score(off: readonly Off[], told: Told): Score {
  const of = (f: (o: Off) => number) => perPass(off, f),
    avg = (v: { value: number }[]) => mean(v.map((q) => q.value));
  const bias = of((o) => o.off),
    within = (q: number) => (o: Off) => Number(o.off >= told.at((1 - q) / 2, o.x.phase) && o.off <= told.at((1 + q) / 2, o.x.phase)),
    in68 = of(within(0.68)),
    [biasFrom, biasTo] = drawn(bias, 1),
    [in68From, in68To] = drawn(in68, 2);
  return {
    passes: bias.length, crps: avg(of((o) => told.crps(o.off, o.x.phase))), rms: Math.sqrt(avg(of((o) => o.off ** 2))), bias: avg(bias), biasFrom, biasTo,
    in68: avg(in68), in95: avg(of(within(0.95))), in68From, in68To,
  }; // prettier-ignore
}

// ---- The study of one split ----
export const offs = (f: Fit, v: readonly Sample[]) => weigh(v.map((x) => ({ x, off: x.m - f.law.at(f.p, x) })));
/** Residuals of training windows that took no part in the fit. */
export function leftOut(l: Law, training: readonly Sample[]) {
  const windows = [...new Set(training.map((x) => x.window))];
  if (!l.start.length || windows.length < 2) return offs(fit(l, training), training);
  return weigh(
    windows.flatMap((w) => {
      const f = fit(l, training.filter((x) => x.window !== w)); // prettier-ignore
      return training.filter((x) => x.window === w).map((x) => ({ x, off: x.m - l.at(f.p, x) }));
    }),
  );
}
interface Entry {
  fit: Fit;
  told: Told;
  /** In training, windows left out in turns. */
  learnt: number;
  validation: Score;
  off: Off[];
}
interface Step {
  from: string;
  to: string;
  training: number;
  gain: number;
  differenceFrom: number;
  differenceTo: number;
  taken: boolean;
}
export function study(samples: readonly Sample[], split: 'sample' | 'second') {
  const training = samples.filter((x) => x[split] === 'training'),
    validation = samples.filter((x) => x[split] === 'validation');
  const entries = new Map<string, Entry>(),
    out = new Map<string, Off[]>();
  for (const l of LAWS) {
    const f = fit(l, training),
      left = leftOut(l, training),
      told = tell('one width', left),
      off = offs(f, validation);
    out.set(l.key, left);
    entries.set(l.key, { fit: f, told, learnt: mean(perPass(left, (o) => told.crps(o.off, o.x.phase)).map((q) => q.value)), validation: score(off, told), off });
  }
  const compare = (name: [string, string], off: Off[][], told: Told[], learnt: number[]): Step => {
    const [a, b] = off.map((o, i) => perPass(o, (q) => told[i]!.crps(q.off, q.x.phase))) as [ReturnType<typeof perPass>, ReturnType<typeof perPass>];
    const was = mean(a.map((q) => q.value)),
      difference = a.map((q, i) => ({ night: q.night, value: b[i]!.value - q.value })),
      [from, to] = drawn(difference, 3),
      gain = -mean(difference.map((q) => q.value)) / was;
    return { from: name[0], to: name[1], training: learnt[1]! - learnt[0]!, gain, differenceFrom: from, differenceTo: to, taken: learnt[1]! < learnt[0]! && gain >= 0.03 && to < 0 };
  };
  let chosen = 'D';
  const steps: Step[] = [];
  const climb = (to: string) => {
    const a = entries.get(chosen)!,
      b = entries.get(to)!,
      step = compare([chosen, to], [a.off, b.off], [a.told, b.told], [a.learnt, b.learnt]);
    steps.push(step);
    if (step.taken) chosen = to;
  };
  climb('P');
  climb('P2');
  climb(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'B'].reduce((a, b) => (entries.get(b)!.learnt < entries.get(a)!.learnt ? b : a)));

  // The distribution, for the law that was chosen.
  const e = entries.get(chosen)!,
    left = out.get(chosen)!;
  let told = e.told;
  const shapes: Step[] = [];
  const learnt = (t: Told) => mean(perPass(left, (o) => t.crps(o.off, o.x.phase)).map((q) => q.value));
  for (const kind of ['the residuals', 'width by phase'] as const) {
    const t = tell(kind, left),
      step = compare([told.kind, kind], [e.off, e.off], [told, t], [learnt(told), learnt(t)]);
    shapes.push(step);
    if (step.taken) told = t;
  }
  const final = score(e.off, told),
    half = mean(e.off.map((o) => (told.at(0.84, o.x.phase) - told.at(0.16, o.x.phase)) / 2));

  const part = (name: string, test: (x: Sample) => boolean) => {
    const v = e.off.filter((o) => test(o.x));
    return { name, ...(v.length ? score(weigh(v), told) : undefined) } as { name: string } & Partial<Score>;
  };
  const deg = (x: Sample) => (x.phase * 180) / Math.PI;
  const phases = [0, 30, 60, 90, 120, 150].map((a) => ({ a, ...part(`phase ${a}°–${a + 30}°`, (x) => deg(x) >= a && deg(x) < a + 30) }));
  const good = phases.map((b) => (b.passes ?? 0) >= 8 && Math.abs(b.bias!) <= 0.35);
  let range: [number, number] | undefined;
  for (let i = 0; i < good.length; i++)
    for (let j = i; j < good.length && good[j]; j++) if (!range || j - i + 1 > (range[1] - range[0]) / 30) range = [i * 30, (j + 1) * 30];
  const others = [
    ...([[0, 600], [600, 900], [900, 3000]] as const).map(([a, b]) => part(`${a}–${b} km`, (x) => x.km >= a && x.km < b)),
    ...([[20, 35], [35, 60], [60, 91]] as const).map(([a, b]) => part(`${a}°–${Math.min(90, b)}° high`, (x) => x.up >= a && x.up < b)),
    part('the Moon up', (x) => x.moon >= 0), part('no Moon', (x) => x.moon < 0),
    ...[2023, 2024, 2025, 2026].map((y) => part(String(y), (x) => Math.floor(x.year) === y)),
  ]; // prettier-ignore
  const size = (v: Sample[]) => ({ passes: new Set(v.map((x) => x.pass)).size, nights: new Set(v.map((x) => x.night)).size, windows: new Set(v.map((x) => x.window)).size, samples: v.length });
  return { split, training: size(training), validation: size(validation), entries, steps, chosen, shapes, told, final, half, phases, others, range };
}
export type Study = ReturnType<typeof study>;

/** Whether the residuals of passes one night apart go together more than those of any two. */
export function leak(samples: readonly Sample[], rounds = 5000) {
  const f = fit(law('P'), samples),
    passes = perPass(offs(f, samples), (o) => o.off),
    centre = mean(passes.map((q) => q.value)),
    r = passes.map((q) => q.value - centre),
    v = mean(r.map((x) => x * x));
  const pairs: [number, number][] = [];
  passes.forEach((a, i) => passes.forEach((b, j) => Math.abs(a.night - b.night) === 1 && i < j && pairs.push([i, j])));
  if (pairs.length < 3) return { pairs: pairs.length, together: NaN, p: NaN };
  const of = (x: number[]) => mean(pairs.map(([i, j]) => x[i]! * x[j]!)) / v,
    is = of(r),
    roll = random(7);
  let over = 0;
  const mixed = [...r];
  for (let k = 0; k < rounds; k++) {
    for (let i = mixed.length - 1; i > 0; i--) {
      const j = Math.floor(roll() * (i + 1));
      [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
    }
    if (of(mixed) >= is) over++;
  }
  return { pairs: pairs.length, together: is, p: (over + 1) / (rounds + 1) };
}

/** The score on validation against the number of passes that the law has learnt from. */
export function learning(samples: readonly Sample[], split: 'sample' | 'second', key: string) {
  const training = [...groups(samples.filter((x) => x[split] === 'training'), (x) => x.pass).values()],
    validation = samples.filter((x) => x[split] === 'validation'),
    roll = random(11),
    sizes = [5, 8, 12, 18, 27, 40, 60, 90].filter((n) => n < training.length);
  return [...sizes, training.length].map((n) => {
    const scores: number[] = [];
    for (let k = 0; k < (n === training.length ? 1 : 30); k++) {
      const pool = [...training],
        taken: Sample[] = [];
      for (let i = 0; i < n; i++) taken.push(...pool.splice(Math.floor(roll() * pool.length), 1)[0]!);
      const f = fit(law(key), taken),
        told = tell('one width', offs(f, taken));
      scores.push(mean(perPass(offs(f, validation), (o) => told.crps(o.off, o.x.phase)).map((q) => q.value)));
    }
    return { n, crps: mean(scores), from: quantile(scores, 0.16), to: quantile(scores, 0.84) };
  });
}
export { perPass };
