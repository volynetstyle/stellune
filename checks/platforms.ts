// What a cell of the matrix (spec/platforms.ts) has shown, from what its page saw (platform.mts). That the sky has
// appeared is not enough: the browser may have fallen back to another adapter, and an app without a single error may
// show a blank frame. Both have happened.
import type { Cell } from '../spec/platforms.ts';
import { SCENES, type Seen } from './platform-page.ts';

export interface Answer {
  cell: string;
  /** The browser's own file, where it is not the one of the machine. */
  exe?: string;
  answered: boolean;
  seconds: number;
  seen: Seen[];
}
/** `works`: the sky of the reference, on the adapter of the cell; `refuses`: no sky, and the app says why, in every
 *  scene; `other`: seen on an adapter that is not the cell's, so nothing is known of it; `broken`: all the rest;
 *  `absent`: no answer at all. */
export type Shown = 'works' | 'refuses' | 'other' | 'broken' | 'absent';
export interface Verdict {
  shown: Shown;
  why: string;
  /** The largest mean and the largest single difference from the reference among the scenes, of 255. */
  mean?: number;
  max?: number;
}
/** Of 255, in a cell of 20 × 20 pixels. Browsers that draw the same sky were 0.17 and 0.8 apart at most
 *  (2026-12-27); a white frame is 48 away. */
export const LIMIT = { mean: 0.5, max: 3 };

export function apart(a: readonly number[], b: readonly number[]) {
  if (a.length !== b.length || !a.length) return { mean: Infinity, max: Infinity };
  let sum = 0,
    max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    sum += d;
    max = Math.max(max, d);
  }
  return { mean: sum / a.length, max };
}

export const nameOf = (seen: Seen | undefined) => {
  const adapter = seen?.adapter;
  if (adapter === undefined) return 'no WebGPU';
  return adapter === null ? 'no adapter' : `${adapter.vendor}/${adapter.architecture}`;
};

export function judge(cell: Cell, answer: Answer | undefined, reference: Answer | undefined): Verdict {
  if (!answer?.seen.length) return { shown: 'absent', why: 'the page has not answered' };
  const { seen } = answer;
  const scenes = cell.scenes ?? SCENES.map(([scene]) => scene);
  if (!answer.answered || scenes.some((scene) => !seen.some((s) => s.scene === scene)))
    return { shown: 'broken', why: `only ${seen.length} of ${scenes.length} scenes` };
  if (seen.every((s) => s.state === 'said' && !s.adapter)) return { shown: 'refuses', why: seen[0]!.message ?? '' };
  for (const s of seen) {
    if (s.state !== 'ready') return { shown: 'broken', why: `${s.scene}: ${s.message ?? 'no sky in time'}` };
    if (s.lost) return { shown: 'broken', why: `${s.scene}: the device is lost, ${s.lost}` };
    if (s.errors.length) return { shown: 'broken', why: `${s.scene}: ${s.errors[0]}` };
  }
  if (cell.get && !answer.exe) return { shown: 'other', why: `the browser of the machine, not ${cell.get}` };
  let mean = 0,
    max = 0;
  for (const s of seen) {
    const right = reference?.seen.find((r) => r.scene === s.scene)?.picture;
    if (!right) return { shown: 'broken', why: `${s.scene}: nothing to compare with` };
    const d = apart(s.picture ?? [], right);
    mean = Math.max(mean, d.mean);
    max = Math.max(max, d.max);
    if (d.mean > LIMIT.mean || d.max > LIMIT.max)
      return { shown: 'broken', why: `${s.scene}: another picture`, mean, max };
  }
  for (const s of seen) {
    const limit = Object.entries(cell.limits ?? {}).find(([name, value]) => s.adapter?.limits[name] !== value);
    if (nameOf(s) !== cell.adapter || limit)
      return {
        shown: 'other',
        why: `on ${nameOf(s)}${limit ? `, ${limit[0]} ${s.adapter?.limits[limit[0]]}` : ''}`,
        mean,
        max,
      };
  }
  return { shown: 'works', why: '', mean, max };
}

/** Against what is recorded in spec/platforms.ts. An absent answer is not a worse one where the machines of CI are
 *  known to be short. */
export function against(cell: Cell, { shown }: Verdict): 'as recorded' | 'worse' | 'better' | 'not run' | 'new' {
  if (!cell.state) return 'new';
  if (shown === cell.state) return 'as recorded';
  if (shown === 'absent' && cell.scarce) return 'not run';
  // What is known to be broken may stop earlier or later.
  if (cell.state === 'broken') return shown === 'works' ? 'better' : 'as recorded';
  return shown === 'works' ? 'better' : 'worse';
}
