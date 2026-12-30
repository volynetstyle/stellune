// Work for the GPU that no frame waits for: the tables of another place, a landscape, the maps of the Milky Way and of the
// Moon. All of it at once would hold up the picture for as long as it takes, on a slow GPU for seconds. So it goes there in
// portions, each after a frame and as large as the frame leaves time for (RenderState.prepare).

/** Gives the GPU about so many units of some work, and tells how many it was given. A unit is a piece of a sky
 *  (skyTable.ts). */
export type Give = (units: number) => number;
/** Has the next of some work given between two frames, with as much of it as there is time for, and resolves then. */
export type Pace = (give: Give) => Promise<void>;
/** Some work in parts, after a `yield 0`. It is told how many units are left for the next part, and tells how many it took. */
export type Parts = Generator<number, void, number>;

/** The units given at once while no frame is drawn. A slow GPU that is given too much at once is taken for stuck. */
export const UNATTENDED = 50;
/** Without a frame for so long, ms, the work goes on by itself: nothing on the page is drawn then. */
const NO_FRAME = 500;

/** The works that wait for the time after a frame, in the order in which they asked for it. */
export class Turns {
  private readonly waiting: Give[] = [];
  private frames = 0;
  /** Whether the last work that had a turn took all of the time that there was: then the GPU is what holds it up. */
  private pressed = false;

  /** `finished` settles when the GPU has done all that it was given. */
  constructor(private readonly finished: () => Promise<unknown>) {}

  get any() {
    return this.waiting.length > 0;
  }
  /** Whether a work waits that would be done sooner if the frames left more time for it. */
  get held() {
    return this.pressed && this.any;
  }

  /** Has some of the work given after the next frame, or soon if there is none. */
  readonly pace: Pace = async (give) => {
    if (document.hidden) {
      await this.finished();
      give(UNATTENDED);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      let { frames } = this;
      const turn: Give = (units) => {
        clearInterval(timer);
        // What fails here fails for whoever asked, and not for the frame.
        try {
          const given = give(units);
          resolve();
          return given;
        } catch (error) {
          reject(error as Error);
          return 0;
        }
      };
      const timer = setInterval(() => {
        if (frames !== this.frames) {
          ({ frames } = this);
          return;
        }
        this.waiting.splice(this.waiting.indexOf(turn), 1);
        turn(UNATTENDED);
      }, NO_FRAME);
      this.waiting.push(turn);
    });
  };

  /** After a frame that leaves time for so many whole units. Tells how many the GPU was given: whole ones as well, so less than
   *  half of one is none. Whoever is not done asks anew, and comes after the others. */
  give(units: number) {
    this.frames++;
    if (!this.waiting.length) this.pressed = false;
    let given = 0;
    while (this.waiting.length && given < units) {
      const left = units - given,
        took = this.waiting.shift()!(left);
      this.pressed = took >= left;
      given += Math.round(took);
    }
    return given;
  }
}

/**
 * Does the work part by part, at most about `most` units of it at a time: between the frames, or without them one portion
 * after another, once `rest` has settled.
 */
export async function inTurns(
  parts: Parts,
  { most, rest, signal, pace }: { most: number; rest: () => Promise<unknown>; signal?: AbortSignal; pace?: Pace },
) {
  let ended = false;
  const give: Give = (units) => {
    if (signal?.aborted) return 0;
    const portion = Math.min(units, most);
    let given = 0;
    while (!ended && given < portion) {
      const { done, value } = parts.next(portion - given);
      if (done) ended = true;
      else given += value;
    }
    return given;
  };
  signal?.throwIfAborted();
  // The first call runs to the first `yield`, and what it passes is lost: a work begins with `yield 0`.
  parts.next(0);
  while (!ended) {
    if (pace) await pace(give);
    else {
      give(most);
      await rest();
    }
    signal?.throwIfAborted();
  }
}
