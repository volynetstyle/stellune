// What is known of a GPU device that was lost: what it was given and when it finished that, for a report that the reader
// can copy. Nothing is sent anywhere, and the place of the observer is not in it.

/** A piece of work: its name, when it began and when it ended, in ms since the page was opened. */
export interface Step {
  name: string;
  from: number;
  to?: number;
}

export interface Loss {
  /** The time of the loss, ms since 1970. */
  at: number;
  /** Since the page was opened, ms. */
  open: number;
  /** Since the first complete sky, ms. Absent if there was none. */
  ready?: number;
  reason: string;
  message: string;
  hidden: boolean;
  /** Frames given to the GPU. */
  frames: number;
  /** The canvas in its own pixels. */
  width: number;
  height: number;
  steps: Step[];
}

/** Lost again this soon after the sky was ready, or before, a device will not hold, ms. A slow one loads for longer. */
const AGAIN = 30_000;
/** So many losses within this time, ms, with the page in view: opening it once more is left to the reader. */
const MANY = 3;
const WITHIN = 600_000;
/** The losses a tab remembers. */
export const REMEMBERED = 5;
/** The steps a loss remembers. */
const STEPS = 24;
/** A lost device answers all it was asked at once. What ended this shortly before the loss may not have, ms. */
const TOGETHER = 100;

const steps: (Step & { last?: Promise<unknown> })[] = [];

/** Notes when `done` settles, under a name. Work given in portions, one after another, is one step. Returns `done`. */
export function follow<T>(name: string, done: Promise<T>, clock = () => performance.now()): Promise<T> {
  let step = steps.at(-1);
  if (step?.name !== name) {
    steps.push((step = { name, from: clock() }));
    if (steps.length > STEPS) steps.shift();
  }
  const own = step;
  own.last = done;
  own.to = undefined;
  const end = () => {
    if (own.last === done) own.to = clock();
  };
  done.then(end, end);
  return done;
}

/** What was followed until `now`. A step without an end is not known to have ended. */
export const followed = (now: number): Step[] =>
  steps.map(({ name, from, to }) => (to !== undefined && now - to > TOGETHER ? { name, from, to } : { name, from }));

/** Whether the reader is asked before the sky is opened again. The last loss is the one that has just happened. */
export function asks(losses: readonly Loss[]) {
  const last = losses.at(-1)!;
  if (losses.length > 1 && (last.ready ?? 0) < AGAIN) return true;
  return losses.filter((loss) => !loss.hidden && last.at - loss.at < WITHIN).length >= MANY;
}

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** The report, a line for each fact. `device` describes the graphics processor and the browser. */
export function report(losses: readonly Loss[], device: readonly string[]) {
  const lines = ['Stellune: the graphics processor stopped', ...device];
  for (const loss of losses) {
    const ready = loss.ready === undefined ? 'no sky yet' : `${seconds(loss.ready)} s after the sky was ready`;
    lines.push(
      '',
      new Date(loss.at).toISOString(),
      `reason: ${loss.reason}: ${loss.message}`,
      `${seconds(loss.open)} s after the page was opened, ${ready}, page ${loss.hidden ? 'hidden' : 'in view'}`,
      `${loss.frames} frames given to the GPU, canvas ${loss.width} × ${loss.height}`,
    );
    for (const { name, from, to } of loss.steps) {
      const end = to === undefined ? '?, not known to have ended' : `${seconds(to)} s`;
      lines.push(`${name}: ${seconds(from)} s to ${end}`);
    }
  }
  return lines.join('\n');
}
