// Validate both sides before relying on hashes or error comparisons. JSON encodes NaN as null.
export type Target = 'scene' | 'points' | 'mask';
export const TARGETS: Target[] = ['scene', 'points', 'mask'];
/** The exposure that the eye is on its way to (adapt.wgsl): a base from before 31 December 2026 has nothing there. */
const AIM = 47;
interface Summary {
  hash: string;
  blocks: number[];
  centroids: number[];
}
export interface Frame {
  targets: Record<Target, Summary>;
  adaptation: number[];
}

export function validateFrame(name: string, frame: Frame, blockCount: number) {
  const check = (label: string, values: number[], count: number) => {
    if (!Array.isArray(values) || values.length !== count || !values.every(Number.isFinite))
      throw Error(`${name} ${label}: invalid samples, expected ${count} finite values`);
  };
  check('adaptation', frame.adaptation, 48); // adapt.wgsl
  for (const target of TARGETS) {
    const summary = frame.targets[target];
    if (!summary || !/^[a-f0-9]{64}$/.test(summary.hash)) throw Error(`${name} ${target}: missing target or digest`);
    check(target + ' blocks', summary.blocks, blockCount * 4);
    check(target + ' centroids', summary.centroids, blockCount * 2);
  }
}

export function compareFrame(name: string, now: Frame, then: Frame, blockCount: number) {
  validateFrame(name, now, blockCount);
  validateFrame(name, then, blockCount);
  const notes: string[] = [],
    failures: string[] = [];
  for (const target of TARGETS) {
    const a = now.targets[target],
      b = then.targets[target];
    if (a.hash === b.hash) {
      if (!a.blocks.every((v, i) => v === b.blocks[i]) || !a.centroids.every((v, i) => v === b.centroids[i]))
        failures.push(`${name} ${target}: identical pixels but inconsistent summary`);
      else notes.push(`${target} exact`);
      continue;
    }
    // Blend order: a few half-float ulps of a texel (2⁻¹⁰ each), and nothing moved.
    const rel = target === 'points' ? 4e-3 : 0;
    let worst = 0,
      moved = 0;
    for (let c = 0; c < 4; c++) {
      let peak = 0;
      for (let i = c; i < b.blocks.length; i += 4) peak = Math.max(peak, Math.abs(b.blocks[i]!));
      for (let i = c; i < b.blocks.length; i += 4) {
        const d =
          Math.abs(a.blocks[i]! - b.blocks[i]!) - rel * Math.max(Math.abs(a.blocks[i]!), Math.abs(b.blocks[i]!));
        worst = Math.max(worst, d / Math.max(peak, 1e-30));
      }
    }
    let peakY = 0;
    for (let i = 1; i < b.blocks.length; i += 4) peakY = Math.max(peakY, b.blocks[i]!);
    for (let k = 0; k < b.centroids.length / 2; k++) {
      if (b.blocks[k * 4 + 1]! < 1e-3 * peakY) continue;
      moved = Math.max(
        moved,
        Math.hypot(a.centroids[2 * k]! - b.centroids[2 * k]!, a.centroids[2 * k + 1]! - b.centroids[2 * k + 1]!),
      );
    }
    notes.push(
      `${target} ${worst > 0 ? `off by ${worst.toExponential(1)} of the peak` : 'within blend order'}, moved ${moved.toFixed(3)} px`,
    );
    if (worst > 1e-5 || moved > 0.05)
      failures.push(
        `${name} ${target}: off by ${worst.toExponential(2)} of the brightest block, a centroid moved ${moved.toFixed(3)} px`,
      );
  }
  const adapt = Math.max(
    ...now.adaptation.map((v, i) =>
      i === AIM && !then.adaptation[i]
        ? 0
        : Math.abs(v - then.adaptation[i]!) / Math.max(Math.abs(then.adaptation[i]!), 1e-30),
    ),
  );
  if (adapt > 1e-3) failures.push(`${name}: adaptation moved by ${adapt.toExponential(2)}`);
  return { notes, failures };
}
