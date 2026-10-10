import * as THREE from 'three';

/** Preserve a nested pass's render target, including its cube face and mip level. */
export function withRendererState<T>(
  renderer: THREE.WebGLRenderer,
  operation: () => T,
  options: { viewport?: boolean } = {},
): T {
  const target = renderer.getRenderTarget();
  const face = renderer.getActiveCubeFace();
  const mip = renderer.getActiveMipmapLevel();
  const viewport = options.viewport ? renderer.getViewport(new THREE.Vector4()) : null;
  const scissor = options.viewport ? renderer.getScissor(new THREE.Vector4()) : null;
  const scissorTest = options.viewport ? renderer.getScissorTest() : false;

  try {
    return operation();
  } finally {
    renderer.setRenderTarget(target, face, mip);
    if (viewport && scissor) {
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
    }
  }
}
