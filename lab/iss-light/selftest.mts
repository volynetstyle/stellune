// The statistics on invented passes, whose law is known: a fault there would not show in a real answer.
//   node --experimental-transform-types lab/iss-light/selftest.mts
import { fit, law, leak, random, study, type Sample } from './study.mts';

const roll = random(5);
const gauss = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll());
function invent(passes: number, slope: number, shared: number): Sample[] {
  const out: Sample[] = [],
    near = new Map<number, number>();
  for (let k = 0; k < passes; k++) {
    const window = Math.floor(k / 6),
      night = 2460000 + window * 30 + (k % 6);
    if (!near.has(window)) near.set(window, gauss() * shared);
    const shift = gauss() * 0.5 + near.get(window)!,
      from = 0.5 + roll() * 1.2;
    for (let i = 0; i < 12; i++) {
      const phase = from + i * 0.05,
        a = roll() * 2 * Math.PI;
      const sun = [Math.cos(a), Math.sin(a), 0] as const;
      out.push({ pass: `p${k}`, night, window, sample: night % 2 ? 'validation' : 'training', second: window % 2 ? 'validation' : 'training', picture: '', phase, km: 500 + 800 * roll(), up: 20 + 60 * roll(), m: -0.7 + slope * (phase - Math.PI / 2) + shift + 0.05 * gauss(), sun, eye: [-sun[1], sun[0], 0], year: 2024, moon: -1 }); // prettier-ignore
    }
  }
  return out;
}
const failures: string[] = [];
const expect = (what: string, holds: boolean, is: unknown) => {
  console.log(`${holds ? 'holds' : 'FAILS'}: ${what} (${String(is)})`);
  if (!holds) failures.push(what);
};
const plain = invent(240, 0.9, 0),
  f = fit(law('P'), plain);
expect('the slope comes back', Math.abs(f.p[1]! - 0.9) < 0.05, f.p[1]);
expect('the level comes back', Math.abs(f.p[0]! + 0.7) < 0.1, f.p[0]);
expect('the scatter between passes comes back', Math.abs(f.between - 0.5) < 0.08, f.between);
expect('the scatter within one comes back', Math.abs(f.within - 0.05) < 0.005, f.within);
const s = study(plain, 'sample');
expect('the line in phase is chosen', s.chosen === 'P', s.chosen);
expect('68 % hold 58 to 78 %', s.final.in68 > 0.58 && s.final.in68 < 0.78, s.final.in68);
expect('95 % hold 90 % or more', s.final.in95 >= 0.9, s.final.in95);
expect('no bias', Math.abs(s.final.bias) < 0.15, s.final.bias);
// The score of a Gaussian that is right is its width over √π.
expect('the score is that of the width', Math.abs(s.final.crps - 0.5025 / Math.sqrt(Math.PI)) < 0.04, s.final.crps);
const residuals = s.shapes[0]!;
expect('residuals told as they are score as the Gaussian that made them', Math.abs(residuals.gain) < 0.05, residuals.gain);
expect('nothing leaks', leak(plain).p > 0.05, leak(plain).p);
const flat = study(invent(240, 0, 0), 'sample');
expect('where phase tells nothing, distance alone stays', flat.chosen === 'D', flat.chosen);
const tied = leak(invent(240, 0.9, 0.5));
expect('windows with a shift of their own are found', tied.p < 0.05, tied.p);
if (failures.length) process.exit(1);
