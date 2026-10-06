import type * as THREE from 'three';

/** Compile the same shader variant used by this pass, without drawing or changing its cache. */
export function compilePass(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  target: THREE.WebGLRenderTarget | null,
) {
  const previous = renderer.getRenderTarget();
  const face = renderer.getActiveCubeFace();
  const mip = renderer.getActiveMipmapLevel();
  try {
    renderer.setRenderTarget(target);
    return renderer.compileAsync(scene, camera);
  } finally {
    renderer.setRenderTarget(previous, face, mip);
  }
}
