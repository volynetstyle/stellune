// How a table of skies over the height of the source has to be made: what is lost between its slices and columns, how far
// down it goes, how the Moon's light is had from the Sun's. From `fine` and `moon` of sky.mts.
//
//   node --experimental-strip-types lab/time-scrub/table.mts <folder>
import { existsSync, readFileSync } from 'node:fs';
import { atmosphereProfile, bandCoefficients } from '../../src/physics/atmosphere.ts';
import { placeColumn } from '../../src/physics/place.ts';
import { refractionTable } from '../../src/physics/refraction.ts';
import { SIGHT_FLOATS, sightTable } from '../../src/physics/sight.ts';
import { lowerAirglow, nightDiffuse, upperAirglow } from '../../src/physics/sources.ts';
import { SOLAR_IRRADIANCE } from '../../src/physics/spectralData.ts';
import { between, colourApart, haze, RAD, seen, skies } from './data.ts';

const folder = process.argv[2]!;
const s = skies(`${folder}/fine`),
  { views, suns, azimuths, values, place } = s,
  { earthRadiusKm, observerKm } = placeColumn(place.site, place.eyeHeight);
const profile = atmosphereProfile(place.atmosphere),
  coefficients = bandCoefficients(place.atmosphere),
  refraction = refractionTable(place.atmosphere, earthRadiusKm, observerKm, profile);
/** Where a source is seen; under the horizon as much higher than it is as at the horizon. */
const lowest = refraction.at(refraction.horizonApparent);
const apparent = (e: number) => {
  const a = refraction.apparentOf(e);
  return Number.isFinite(a) ? a : e + lowest;
};
console.log(
  `${folder}: ${views.length} views, ${suns.length} suns, ${azimuths} azimuths; horizon ${(refraction.horizonApparent / RAD).toFixed(2)}`,
);
const pad = (v: number, digits = 2, width = 6) => v.toFixed(digits).padStart(width);

// ---- the night's own light, by the rays alone
const steps = 64,
  sight = sightTable(profile, earthRadiusKm, observerKm, { elevations: views.map((e) => e * RAD), steps });
const night = views.map((_, row) => {
  const bands = Array.from({ length: 16 }, (_, b) => {
    let left = 1,
      sum = 0,
      at = row * (steps + 1) * SIGHT_FLOATS;
    for (let i = 0; i < steps; i++, at += SIGHT_FLOATS) {
      const r = coefficients.rayleigh[b]! * sight[at + 4]!,
        a = coefficients.aerosol[b]! * sight[at + 5]!,
        depth = r + a + coefficients.ozone[b]! * sight[at + 6]!;
      const share = left * (depth > 1e-9 ? -Math.expm1(-depth) / depth : 1);
      sum += share * 0.5 * (r + a * place.atmosphere.aerosolAlbedo) * nightDiffuse[b]!;
      left *= Math.exp(-depth);
    }
    if (!sight[at]) sum += left * (lowerAirglow[b]! * sight[at + 4]! + upperAirglow[b]! * sight[at + 5]!);
    return sum / SOLAR_IRRADIANCE[b]!;
  });
  return seen(bands);
});
console.log('the night, Y, by view:', night.map((n) => n[1]!.toExponential(1)).join(' '));

// ---- folded for the eye
const texels = views.length * azimuths,
  smooth = new Float64Array(suns.length * texels * 4),
  aerosol = new Float64Array(suns.length * texels * 4),
  phase = new Float64Array(suns.length * texels);
for (let t = 0, i = 0; t < suns.length; t++) {
  const source = apparent(suns[t]! * RAD);
  for (let row = 0; row < views.length; row++)
    for (let c = 0; c < azimuths; c++, i++) {
      smooth.set(seen(values, 32 * i), 4 * i);
      aerosol.set(seen(values, 32 * i + 16), 4 * i);
      phase[i] = haze(s, between(views[row]! * RAD, source, (Math.PI * c) / (azimuths - 1)));
    }
}
const whole = (i: number, add?: readonly number[]) =>
  [0, 1, 2, 3].map((k) => smooth[4 * i + k]! + phase[i]! * aerosol[4 * i + k]! + (add ? add[k]! : 0));
const zenith = (t: number) => whole(t * texels)[1]!;
const slice = (sun: number) => suns.findIndex((v) => Math.abs(v - sun) < 1e-6);

console.log(
  "\nBy the Sun: the brightest over the night, Y and V′ | how many times the least of a slice goes into its most, smooth and aerosol | the zenith's Y | the most",
);
for (const sun of [-24, -22, -20, -19, -18, -17, -16, -15, -14, -12, -10, -8, -6, -4, -2, 0, 5, 20, 60]) {
  const t = slice(sun),
    most = [0, 0],
    range = [Infinity, 0, Infinity, 0];
  for (let i = 0; i < texels; i++) {
    const at = t * texels + i,
      l = whole(at),
      n = night[Math.floor(i / azimuths)]!;
    most[0] = Math.max(most[0]!, l[1]! / n[1]!);
    most[1] = Math.max(most[1]!, l[3]! / n[3]!);
    for (let k = 0; k < 4; k++) {
      range[0] = Math.min(range[0]!, smooth[4 * at + k]!);
      range[1] = Math.max(range[1]!, smooth[4 * at + k]!);
      range[2] = Math.min(range[2]!, aerosol[4 * at + k]!);
      range[3] = Math.max(range[3]!, aerosol[4 * at + k]!);
    }
  }
  const e = (v: number) => v.toExponential(1);
  console.log(
    String(sun).padStart(4),
    most.map(e).join(' '),
    '|',
    e(range[1]! / range[0]!),
    e(range[3]! / range[2]!),
    '|',
    zenith(t).toExponential(3),
    '|',
    e(range[1]!),
    e(range[3]!),
  );
}

// ---- between slices
type Way = 'plain' | 'over the zenith' | 'logarithms';
/** Reads the middle between slices `h` apart, by four of them or by two: the largest errors of all texels. */
function middle(t: number, h: number, way: Way, four: boolean) {
  const nodes = (four ? [-1.5, -0.5, 0.5, 1.5] : [-0.5, 0.5]).map((k) => slice(suns[t]! + k * h)),
    weights = four ? [-1 / 16, 9 / 16, 9 / 16, -1 / 16] : [0.5, 0.5];
  if (nodes.some((n) => n < 0)) return undefined;
  const scale = nodes.map((n) => (way === 'over the zenith' ? zenith(t) / zenith(n) : 1));
  const mix = (of: Float64Array, i: number, k: number) => {
    let sum = 0;
    for (let j = 0; j < nodes.length; j++) {
      const v = of[4 * (nodes[j]! * texels + i) + k]! * scale[j]!;
      sum += weights[j]! * (way === 'logarithms' ? Math.log(Math.max(v, 1e-30)) : v);
    }
    return way === 'logarithms' ? Math.exp(sum) : sum;
  };
  const worst = [0, 0, 0];
  for (let i = 0; i < texels; i++) {
    const here = t * texels + i,
      n = night[Math.floor(i / azimuths)]!,
      want = whole(here, n),
      got = [0, 1, 2, 3].map((k) => mix(smooth, i, k) + phase[here]! * mix(aerosol, i, k) + n[k]!);
    worst[0] = Math.max(worst[0]!, Math.abs(got[1]! / want[1]! - 1));
    worst[1] = Math.max(worst[1]!, Math.abs(got[3]! / want[3]! - 1));
    worst[2] = Math.max(worst[2]!, colourApart(got, want));
  }
  return worst;
}
function spaced(bins: readonly number[], spaces: number[], way: Way, four: boolean) {
  console.log(
    `\nBetween slices, ${four ? 'by four' : 'by two'}, ${way}: Y, % | V′, % | u'v' in thousandths, the worst of all views; columns: slices apart by`,
    ...spaces,
  );
  for (let b = 0; b + 1 < bins.length; b++) {
    const all = spaces.map((h) => {
      const worst = [0, 0, 0];
      suns.forEach((sun, t) => {
        if (sun < bins[b]! || sun >= bins[b + 1]!) return;
        middle(t, h, way, four)?.forEach((v, k) => (worst[k] = Math.max(worst[k]!, v)));
      });
      return worst;
    });
    console.log(
      `${bins[b]}…${bins[b + 1]}`.padEnd(9),
      [0, 1, 2].map((k) => all.map((w) => pad(w[k]! * (k === 2 ? 1000 : 100))).join(' ')).join(' | '),
    );
  }
}
const LOW = [-24, -20, -18, -16, -14, -12, -10, -8, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 5, 8],
  HIGH = [8, 14, 20, 30, 45, 60, 75];
for (const [way, four] of [
  ['plain', false],
  ['plain', true],
  ['over the zenith', true],
  ['logarithms', true],
] as [Way, boolean][])
  spaced(LOW, [0.25, 0.5, 0.75, 1, 1.5, 2, 3], way, four);
for (const four of [false, true]) spaced(HIGH, [2, 4, 6, 8, 10, 14], 'plain', four);

// ---- between columns
console.log("\nBetween columns of azimuth, plain: Y, % | u'v' in thousandths; 33 by two, 33 by four, 17 by two, 17 by four");
[...LOW, 90].forEach((to, b, all) => {
  if (!b) return;
  const from = all[b - 1]!;
  const errors = (
    [
      [2, false],
      [2, true],
      [4, false],
      [4, true],
    ] as const
  ).map(([stride, four]) => {
    const worst = [0, 0];
    suns.forEach((sun, t) => {
      if (sun < from || sun >= to || (sun < 8 && sun % 0.5)) return;
      for (let row = 0; row < views.length; row++)
        for (let c = stride / 2; c < azimuths; c += stride) {
          const first = (t * views.length + row) * azimuths,
            here = first + c,
            turn = (x: number) => (x < 0 ? -x : x > azimuths - 1 ? 2 * (azimuths - 1) - x : x);
          const nodes = (four ? [-1.5, -0.5, 0.5, 1.5] : [-0.5, 0.5]).map((k) => first + turn(c + k * stride)),
            weights = four ? [-1 / 16, 9 / 16, 9 / 16, -1 / 16] : [0.5, 0.5],
            n = night[row]!,
            want = whole(here, n);
          const got = [0, 1, 2, 3].map((k) =>
            nodes.reduce(
              (sum, at, j) => sum + weights[j]! * (smooth[4 * at + k]! + phase[here]! * aerosol[4 * at + k]!),
              n[k]!,
            ),
          );
          worst[0] = Math.max(worst[0]!, Math.abs(got[1]! / want[1]! - 1));
          worst[1] = Math.max(worst[1]!, colourApart(got, want));
        }
    });
    return worst;
  });
  console.log(
    `${from}…${to}`.padEnd(9),
    [0, 1].map((k) => errors.map((w) => pad(w[k]! * (k ? 1000 : 100))).join(' ')).join(' | '),
  );
});

// ---- the Moon's light from the Sun's
if (existsSync(`${folder}/moon.json`)) {
  const spectra = JSON.parse(readFileSync(`${folder}/moon.json`, 'utf8')) as Record<string, number[]>;
  /** Spectra of skies, over that of the Sun, by a rule that knows no place: scattered by air or haze, dimmed on the way. */
  const family: number[][] = [];
  for (const power of [4.1, 1.3, 0])
    for (const air of [0, 0.5, 1, 2, 4, 8, 16, 32])
      for (const gas of [0, 2, 6, 14])
        for (const fog of [0, 0.3, 1.2])
          family.push(
            Array.from({ length: 16 }, (_, b) => {
              const nm = 392.5 + 25 * b,
                depth = 0.098 * (550 / nm) ** 4.1 * air + fog * (nm / 550) ** -1.3 + coefficients.ozone[b]! * gas * 8.6;
              return (nm / 550) ** -power * Math.exp(-depth);
            }),
          );
  /** Four equations. */
  const solve = (m: number[][], y: number[]) => {
    const a = m.map((r, i) => [...r, y[i]!]);
    for (let i = 0; i < 4; i++) {
      let p = i;
      for (let r = i; r < 4; r++) if (Math.abs(a[r]![i]!) > Math.abs(a[p]![i]!)) p = r;
      [a[i], a[p]] = [a[p]!, a[i]!];
      for (let r = 0; r < 4; r++) {
        if (r === i) continue;
        const f = a[r]![i]! / a[i]![i]!;
        for (let c = i; c < 5; c++) a[r]![c]! -= f * a[i]![c]!;
      }
    }
    return a.map((r, i) => r[4]! / r[i]!);
  };
  const light = (at: number) =>
    Array.from({ length: 16 }, (_, b) => values[32 * at + b]! + phase[at]! * values[32 * at + 16 + b]!);
  const own: number[][] = [];
  for (let t = 0; t < suns.length; t += 7)
    if (suns[t]! > -9) for (let i = 0; i < texels; i += 5) own.push(light(t * texels + i));
  for (const [name, samples] of [
    ['a rule for all places', family],
    ['the skies themselves', own],
  ] as const) {
    console.log(
      `\nThe Moon's sky by a matrix from the Sun's, fitted to ${name} (${samples.length}), the worst of all skies of a Moon above -9: Y, % | V′, % | u'v' in thousandths || one number instead of a matrix || with the night: Y, u'v'`,
    );
    for (const [when, over] of Object.entries(spectra)) {
      const matrix = [0, 1, 2, 3].map((k) => {
        const m = Array.from({ length: 4 }, () => [0, 0, 0, 0]),
          y = [0, 0, 0, 0];
        for (const x of samples) {
          const c = seen(x),
            w = seen(x, 0, over)[k]!,
            weight = 1 / w ** 2;
          for (let i = 0; i < 4; i++) {
            y[i]! += weight * w * c[i]!;
            for (let j = 0; j < 4; j++) m[i]![j]! += weight * c[i]! * c[j]!;
          }
        }
        return solve(m, y);
      });
      const worst = new Array<number>(8).fill(0);
      for (let t = 0; t < suns.length; t++) {
        if (suns[t]! < -9 || (suns[t]! < 8 && suns[t]! % 0.5)) continue;
        for (let i = 0; i < texels; i += 3) {
          const bands = light(t * texels + i),
            c = seen(bands),
            want = seen(bands, 0, over),
            got = matrix.map((r) => r.reduce((sum, v, j) => sum + v * c[j]!, 0)),
            plain = c.map((v) => v * over[6]!),
            n = night[Math.floor(i / azimuths)]!,
            add = (v: readonly number[]) => v.map((x, k) => x + n[k]!);
          [
            Math.abs(got[1]! / want[1]! - 1),
            Math.abs(got[3]! / want[3]! - 1),
            colourApart(got, want),
            Math.abs(plain[1]! / want[1]! - 1),
            Math.abs(plain[3]! / want[3]! - 1),
            colourApart(plain, want),
            Math.abs(add(got)[1]! / add(want)[1]! - 1),
            colourApart(add(got), add(want)),
          ].forEach((v, k) => (worst[k] = Math.max(worst[k]!, v)));
        }
      }
      const by = [100, 100, 1000, 100, 100, 1000, 100, 1000];
      console.log(
        when,
        worst.map((v, k) => pad(v * by[k]!, 2, 7) + (k === 2 || k === 5 ? ' ||' : '')).join(' '),
        ' light',
        over[6]!.toExponential(2),
      );
    }
  }
  console.log('\nThe full Moon over the night, Y, the brightest of all views, by the height of the Moon');
  const full = Object.values(spectra)[0]!;
  for (const h of [-14, -12, -11, -10, -9, -8, -7, -6, -5, -4, -2, 0]) {
    let most = 0;
    for (let i = 0; i < texels; i++)
      most = Math.max(most, (whole(slice(h) * texels + i)[1]! * full[6]!) / night[Math.floor(i / azimuths)]![1]!);
    console.log(String(h).padStart(4), most.toExponential(2));
  }
}
