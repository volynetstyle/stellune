import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { withRendererState } from '../src/adapters/three/rendererState.ts';

test('nested passes restore cube face, mip, viewport and scissor after failure', () => {
  const original = new THREE.WebGLRenderTarget(32, 32);
  const inner = new THREE.WebGLRenderTarget(16, 16);
  const state = {
    target: original as ReturnType<THREE.WebGLRenderer['getRenderTarget']>,
    face: 3,
    mip: 2,
    viewport: new THREE.Vector4(1, 2, 3, 4),
    scissor: new THREE.Vector4(5, 6, 7, 8),
    scissorTest: true,
  };
  const methods: Pick<
    THREE.WebGLRenderer,
    | 'getRenderTarget'
    | 'getActiveCubeFace'
    | 'getActiveMipmapLevel'
    | 'setRenderTarget'
    | 'getViewport'
    | 'getScissor'
    | 'getScissorTest'
    | 'setViewport'
    | 'setScissor'
    | 'setScissorTest'
  > = {
    getRenderTarget: () => state.target,
    getActiveCubeFace: () => state.face,
    getActiveMipmapLevel: () => state.mip,
    setRenderTarget: (target, face = 0, mip = 0) => {
      state.target = target as ReturnType<THREE.WebGLRenderer['getRenderTarget']>;
      state.face = face;
      state.mip = mip;
    },
    getViewport: (v) => v.copy(state.viewport),
    getScissor: (v) => v.copy(state.scissor),
    getScissorTest: () => state.scissorTest,
    setScissorTest: (value) => {
      state.scissorTest = value;
    },
    setViewport: (v) => {
      if (v instanceof THREE.Vector4) state.viewport.copy(v);
    },
    setScissor: (v) => {
      if (v instanceof THREE.Vector4) state.scissor.copy(v);
    },
  };
  // No GL context is needed to verify state ownership between nested passes.
  const renderer = methods as THREE.WebGLRenderer;
  const failure = new Error('pass failed');
  assert.throws(
    () =>
      withRendererState(
        renderer,
        () => {
          renderer.setRenderTarget(inner, 1, 0);
          withRendererState(
            renderer,
            () => {
              renderer.setRenderTarget(null);
              renderer.setViewport(new THREE.Vector4());
              renderer.setScissor(new THREE.Vector4());
              renderer.setScissorTest(false);
              throw failure;
            },
            { viewport: true },
          );
        },
        { viewport: true },
      ),
    (error) => error === failure,
  );
  assert.equal(state.target, original);
  assert.equal(state.face, 3);
  assert.equal(state.mip, 2);
  assert.deepEqual(state.viewport.toArray(), [1, 2, 3, 4]);
  assert.deepEqual(state.scissor.toArray(), [5, 6, 7, 8]);
  assert.equal(state.scissorTest, true);
  original.dispose();
  inner.dispose();
});
