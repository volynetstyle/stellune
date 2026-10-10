import test from 'node:test';
import assert from 'node:assert/strict';
import { createGpuTimer } from '../src/engine/scene/gpuTimer.ts';

function fixture(supported = true) {
  let available = false;
  let disjoint = false;
  let lost = false;
  let created = 0;
  let resultReads = 0;
  let active = false;
  const deleted: WebGLQuery[] = [];
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    getExtension: () => (supported ? { TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 } : null),
    getParameter: () => disjoint,
    isContextLost: () => lost,
    createQuery: () => ({ id: ++created }),
    beginQuery() {
      assert.equal(active, false, 'queries must never nest');
      active = true;
    },
    endQuery() {
      assert.equal(active, true);
      active = false;
    },
    deleteQuery: (query: WebGLQuery) => deleted.push(query),
    getQueryParameter(_: WebGLQuery, parameter: number) {
      if (parameter === 1) return available;
      resultReads++;
      assert.equal(available, true, 'reading an unavailable result can stall rendering');
      return 2_500_000;
    },
  } as unknown as WebGL2RenderingContext;
  const timer = createGpuTimer(gl);
  return {
    timer,
    deleted,
    created: () => created,
    resultReads: () => resultReads,
    ready: () => (available = true),
    disjoint: () => (disjoint = true),
    loseContext: () => (lost = true),
  };
}

test('GPU timing stays inert by default and gracefully handles unsupported extensions', () => {
  for (const supported of [true, false]) {
    const f = fixture(supported);
    f.timer.end(f.timer.begin('scene'));
    f.timer.poll();
    assert.equal(f.created(), 0);
    f.timer.setEnabled(true);
    assert.equal(f.timer.inspect().supported, supported);
    f.timer.end(f.timer.begin('scene'));
    assert.equal(f.created(), supported ? 1 : 0);
    f.timer.dispose();
  }
});

test('GPU results arrive asynchronously and are converted from nanoseconds to milliseconds', () => {
  const f = fixture();
  f.timer.setEnabled(true);
  const outer = f.timer.begin('scene');
  f.timer.end(f.timer.begin('nested'));
  f.timer.end(outer);
  f.timer.poll();
  assert.equal(f.resultReads(), 0);
  assert.equal(f.timer.inspect().pending, 1);
  f.ready();
  f.timer.poll();
  assert.deepEqual(f.timer.inspect().passes['scene'], {
    count: 1,
    meanMs: 2.5,
    medianMs: 2.5,
    p95Ms: 2.5,
  });
  assert.equal(f.deleted.length, 1);
  assert.equal(f.timer.inspect().dropped, 1);
});

test('GPU query backlog is bounded and disjoint results are discarded without readback', () => {
  const f = fixture();
  f.timer.setEnabled(true);
  for (let i = 0; i < 200; i++) f.timer.end(f.timer.begin('scene'));
  assert.equal(f.created(), 96);
  assert.equal(f.timer.inspect().dropped, 104);
  f.disjoint();
  f.timer.poll();
  assert.equal(f.resultReads(), 0);
  assert.equal(f.timer.inspect().discarded, 96);
  assert.equal(f.timer.inspect().pending, 0);
  assert.equal(f.deleted.length, 96);
  f.timer.dispose();
  assert.equal(f.deleted.length, 96, 'disposal must not delete queries twice');
});

test('disabling or losing the context cleans up pending queries and resetting starts a new epoch', () => {
  const f = fixture();
  f.timer.setEnabled(true);
  f.timer.end(f.timer.begin('scene'));
  f.ready();
  f.timer.poll();
  f.timer.end(f.timer.begin('scene'));
  f.timer.setEnabled(false);
  assert.equal(f.deleted.length, 2);
  assert.deepEqual(f.timer.inspect().passes, {});
  f.timer.setEnabled(true);
  f.timer.end(f.timer.begin('scene'));
  f.loseContext();
  f.timer.poll();
  assert.equal(f.timer.inspect().pending, 0);
  assert.equal(f.timer.begin('scene'), null);
  f.timer.dispose();
  assert.equal(f.deleted.length, 3);
  f.timer.setEnabled(true);
  assert.equal(f.timer.inspect().enabled, false);
});
