// GPU pass timings from timestamp queries (when the device has 'timestamp-query'): each pass labelled, resolved
// per frame and read back without stalling (frames whose read-back buffer is busy are skipped).
const CAPACITY = 64;
const MAX_READBACKS = 8;

export interface FrameTiming {
  readonly id: number;
  readonly labels: string[];
  status: 'pending' | 'complete' | 'overflow' | 'incomplete' | 'busy' | 'invalid' | 'read-error';
  ms?: number;
  passes?: number[];
}

export class GpuTimer {
  private readonly querySet: GPUQuerySet;
  private readonly resolve: GPUBuffer;
  private readonly free: GPUBuffer[] = [];
  private labels: string[] = [];
  private frame?: FrameTiming;
  private overflow = false;
  private readonly pending = new Set<Promise<void>>();
  private allocated = 0;
  /** Per label, the durations of every collected frame, ms. */
  readonly samples = new Map<string, number[]>();

  constructor(private readonly device: GPUDevice) {
    this.querySet = device.createQuerySet({ type: 'timestamp', count: CAPACITY * 2 });
    this.resolve = device.createBuffer({
      size: CAPACITY * 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
  }

  static supported(device: GPUDevice) {
    return device.features.has('timestamp-query');
  }

  /** Opt in for one render submission. Preparation encoders outside this interval remain pass-only. */
  beginFrame(id: number): FrameTiming {
    if (this.frame || this.labels.length) throw Error('Previous GPU submission is unfinished');
    return (this.frame = { id, labels: this.labels, status: 'pending' });
  }

  /** Call only after the measurement window, never from the render loop. */
  async drain() {
    await Promise.all(this.pending);
  }

  /** Timestamp writes for the next pass, or undefined when the frame is full. */
  pass(label: string): GPUComputePassTimestampWrites | undefined {
    if (this.labels.length >= CAPACITY) {
      this.overflow = true;
      return undefined;
    }
    const i = this.labels.push(label) - 1;
    return { querySet: this.querySet, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 };
  }

  /** Records the resolve at the end of the frame's encoder; call after the last timed pass. */
  finish(encoder: GPUCommandEncoder): (() => void) | undefined {
    const { labels, frame, overflow } = this;
    this.labels = [];
    this.frame = undefined;
    this.overflow = false;
    if (overflow || !labels.length || (frame && labels.at(-1) !== 'display')) {
      if (frame) frame.status = overflow ? 'overflow' : 'incomplete';
      return;
    }
    if (!this.free.length && this.allocated >= MAX_READBACKS) {
      if (frame) frame.status = 'busy';
      return;
    }
    if (!this.free.length) this.allocated++;
    const target =
      this.free.pop() ??
      this.device.createBuffer({ size: CAPACITY * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    encoder.resolveQuerySet(this.querySet, 0, labels.length * 2, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, target, 0, labels.length * 16);
    // After submit: map and collect.
    return () => {
      const read = target
        .mapAsync(GPUMapMode.READ)
        .then(
          () => {
            try {
              const t = new BigUint64Array(target.getMappedRange(), 0, labels.length * 2);
              const span = Number(t.at(-1)! - t[0]!) / 1e6;
              const passes = labels.map((_, i) => Number(t[2 * i + 1]! - t[2 * i]!) / 1e6);
              if (
                span <= 0 ||
                span >= 1e4 ||
                passes.some((ms) => ms < 0 || ms > span) ||
                t.some((v, i) => v < t[0]! || v > t.at(-1)! || (i > 0 && i % 2 === 0 && v < t[i - 2]!))
              ) {
                if (frame) frame.status = 'invalid';
                return;
              }
              labels.forEach((label, i) => {
                (this.samples.get(label) ?? this.samples.set(label, []).get(label)!).push(passes[i]!);
              });
              if (frame) {
                frame.passes = passes;
                frame.ms = span;
                frame.status = 'complete';
              }
            } finally {
              target.unmap();
              this.free.push(target);
            }
          },
          () => {
            if (frame) frame.status = 'read-error';
            target.destroy();
            this.allocated--;
          },
        )
        .finally(() => this.pending.delete(read));
      this.pending.add(read);
    };
  }

  /** Median and 95th percentile per label. */
  summary(): Record<string, { median: number; p95: number; count: number }> {
    const out: Record<string, { median: number; p95: number; count: number }> = {};
    for (const [label, values] of this.samples) {
      const v = [...values].sort((a, b) => a - b);
      const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * v.length))]!;
      out[label] = { median: q(0.5), p95: q(0.95), count: v.length };
    }
    return out;
  }
}
