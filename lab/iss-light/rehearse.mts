// Invented results for every picture of the plan, as many and as broken as the real ones may be. report.mts is run on them before it is
// needed, for nobody will be there when it is.
//   node --experimental-transform-types lab/iss-light/rehearse.mts <folder of plan.mts> <results>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlannedPass } from './plan.mts';
import { random } from './study.mts';

const [plan = '', results = ''] = process.argv.slice(2);
const { passes } = JSON.parse(readFileSync(join(plan, 'plan.json'), 'utf8')) as { passes: PlannedPass[] };
mkdirSync(results, { recursive: true });
const roll = random(3),
  gauss = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll());
for (const p of passes) {
  const shift = 0.5 * gauss(),
    start = p.shots[0]!.ms / 1000,
    enters = roll() < 0.4,
    from = 30 + 80 * roll();
  for (const s of p.shots) {
    const file = join(results, `${s.id.replaceAll(':', '-')}.json`),
      about = { id: s.id, pass: p.pass, shot: s },
      luck = roll(),
      mascot = s.camera === 'MASCOT';
    if (luck < 0.02) continue;
    if (luck < 0.06) {
      writeFileSync(file, JSON.stringify({ status: luck < 0.04 ? 'not fetched' : 'not measured', ...about, reason: 'rehearsal' }));
      continue;
    }
    const old = s.ms < Date.UTC(2023, 8, 1) && !mascot,
      seconds = [];
    for (let t = 0.5; t < s.exposure; t += mascot ? 5 : 1) {
      const utc = s.ms / 1000 + t,
        u = utc - start,
        phase = from + u * 0.25,
        km = 450 + Math.abs(u - 100) * 5,
        daylight = enters ? 20 - u * 0.15 : 30,
        fall = daylight < 4 ? (4 - daylight) ** 1.3 : 0,
        flash = roll() < 0.002 ? 1 : 0;
      const at1000 = -0.6 + 0.012 * (phase - 90) + shift + fall - flash + 0.03 * gauss() + (mascot ? -0.15 : 0),
        v = at1000 + 5 * Math.log10(km / 1000),
        a = (phase * Math.PI) / 180;
      seconds.push({ t, utc, phase, km, up: Math.max(15, 70 - Math.abs(u - 100) * 0.35), daylight, v: roll() < 0.01 ? null : v, wide: v + 0.02 + 0.01 * gauss(), error: 0.01, at1000, line2005: 0, peak: old && at1000 < -1 ? 65000 : 9000, hidden: 0, speed: 20, sunX: Math.cos(a), sunY: Math.sin(a), sunZ: 0, eyeX: 0.6, eyeY: 0, eyeZ: -0.8 });
    }
    const n = mascot ? 40 : 180;
    writeFileSync(file, JSON.stringify({
      status: 'measured', ...about, source: { bytes: 1, sha256: 'rehearsal' }, name: s.id, found: roll() > 0.03, age: 20, width: mascot ? 580 : old ? 4096 : 8750, exposure: s.exposure, matched: roll() < 0.08 ? 5 : 500,
      place: { off: 0.01, pieces: 50, drift: 0 }, edges: { opens: { off: gauss() * 0.3, wrong: 0, of: 200 }, closes: { off: gauss() * 0.3, wrong: 0, of: 200 } },
      stars: { full: 60_000, all: 2 * n, clean: 2 * n, fitted: n, held: { n, mean: 0, rms: 0.05 + 0.12 * roll(), far: 0 }, near: { n: 8, mean: 0.02 * gauss(), rms: 0.05 }, slope: { value: 0.005 * gauss(), error: 0.006 }, growth: 0.03, missed: [0.02, 0.01] },
      lost: [0.6, 0.15], colour: [0.01, -0.01], seconds,
    })); // prettier-ignore
  }
}
