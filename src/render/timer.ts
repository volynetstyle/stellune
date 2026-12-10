// GPU pass timings from timestamp queries (when the device has 'timestamp-query'): each pass labelled, resolved
// per frame and read back without stalling (frames whose read-back buffer is busy are skipped).
const CAPACITY = 64;

export class GpuTimer {
  private readonly querySet: GPUQuerySet;
  private readonly resolve: GPUBuffer;
  private readonly free: GPUBuffer[] = [];
  private labels: string[] = [];
  /** Per label, the durations of every collected frame, ms. */
  readonly samples = new Map<string, number[]>();

  constructor(private readonly device: GPUDevice) {
    this.querySet = device.createQuerySet({ type: 'timestamp', count: CAPACITY * 2 });
    this.resolve = device.createBuffer({ size: CAPACITY * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  }

  static supported(device: GPUDevice) { return device.features.has('timestamp-query'); }

  /** Timestamp writes for the next pass, or undefined when the frame is full. */
  pass(label: string): GPUComputePassTimestampWrites | undefined {
    if (this.labels.length >= CAPACITY) return undefined;
    const i = this.labels.push(label) - 1;
    return { querySet: this.querySet, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 };
  }

  /** Records the resolve at the end of the frame's encoder; call after the last timed pass. */
  finish(encoder: GPUCommandEncoder): (() => void) | undefined {
    const labels = this.labels;
    this.labels = [];
    if (!labels.length) return undefined;
    const target = this.free.pop() ?? this.device.createBuffer({ size: CAPACITY * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    encoder.resolveQuerySet(this.querySet, 0, labels.length * 2, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, target, 0, labels.length * 16);
    // After submit: map and collect.
    return () => {
      void target.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigInt64Array(target.getMappedRange());
        labels.forEach((label, i) => {
          const ms = Number(t[2 * i + 1]! - t[2 * i]!) / 1e6;
          if (ms >= 0 && ms < 1e4) (this.samples.get(label) ?? this.samples.set(label, []).get(label)!).push(ms);
        });
        target.unmap();
        this.free.push(target);
      });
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
