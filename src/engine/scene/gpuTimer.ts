/** Asynchronous GPU timings. Results are read only after QUERY_RESULT_AVAILABLE. */
export function createGpuTimer(gl: WebGL2RenderingContext) {
  let extension: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  let enabled = false;
  let supported: boolean | null = null;
  let disposed = false;
  let active: WebGLQuery | null = null;
  const pending: { query: WebGLQuery; pass: string }[] = [];
  const samples = new Map<string, { count: number; totalMs: number; recentMs: number[] }>();
  let dropped = 0;
  let discarded = 0;
  const capacity = 96;
  const windowSize = 120;

  function clearPending() {
    for (const { query } of pending) gl.deleteQuery(query);
    discarded += pending.length;
    pending.length = 0;
  }

  return {
    setEnabled(value: boolean) {
      if (disposed) return;
      enabled = value;
      if (value) {
        extension = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        supported = extension !== null;
        // Start a fresh measurement epoch, including clearing a prior disjoint flag.
        if (extension) gl.getParameter(extension.GPU_DISJOINT_EXT);
      }
      clearPending();
      samples.clear();
      dropped = discarded = 0;
    },
    begin(pass: string): WebGLQuery | null {
      if (!enabled || !extension || disposed || gl.isContextLost()) return null;
      // TIME_ELAPSED queries cannot nest. Never terminate a caller's active query.
      if (active || pending.length >= capacity) {
        dropped++;
        return null;
      }
      const query = gl.createQuery();
      if (!query) {
        dropped++;
        return null;
      }
      gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
      active = query;
      pending.push({ query, pass });
      return query;
    },
    end(query: WebGLQuery | null) {
      if (!query || active !== query || !extension) return;
      gl.endQuery(extension.TIME_ELAPSED_EXT);
      active = null;
    },
    poll() {
      if (!enabled || !extension || disposed) return;
      if (gl.isContextLost() || gl.getParameter(extension.GPU_DISJOINT_EXT)) {
        clearPending();
        return;
      }
      // Queries are submitted in order; stop as soon as the oldest is unavailable.
      while (pending.length && pending[0]!.query !== active) {
        const { query, pass } = pending[0]!;
        if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
        const ms = Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6;
        gl.deleteQuery(query);
        pending.shift();
        if (!Number.isFinite(ms) || ms < 0) {
          discarded++;
          continue;
        }
        let entry = samples.get(pass);
        if (!entry) {
          entry = { count: 0, totalMs: 0, recentMs: [] };
          samples.set(pass, entry);
        }
        entry.count++;
        entry.totalMs += ms;
        if (entry.recentMs.length === windowSize) entry.recentMs.shift();
        entry.recentMs.push(ms);
      }
    },
    inspect() {
      return {
        enabled,
        supported,
        pending: pending.length,
        dropped,
        discarded,
        windowSize,
        passes: Object.fromEntries(
          [...samples].map(([pass, entry]) => {
            const sorted = [...entry.recentMs].sort((a, b) => a - b);
            return [
              pass,
              {
                count: entry.count,
                meanMs: entry.totalMs / entry.count,
                medianMs: sorted[Math.floor(sorted.length / 2)]!,
                p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!,
              },
            ];
          }),
        ),
      };
    },
    dispose() {
      if (active && extension && !gl.isContextLost()) gl.endQuery(extension.TIME_ELAPSED_EXT);
      active = null;
      clearPending();
      samples.clear();
      enabled = false;
      disposed = true;
    },
  };
}

export type GpuTimer = ReturnType<typeof createGpuTimer>;
