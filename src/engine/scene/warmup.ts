import type * as THREE from 'three';
import { withRendererState } from '../../shared/three/rendererState.ts';

/** Compile the same shader variant used by this pass, without drawing or changing its cache. */
export function compilePass(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  target: THREE.WebGLRenderTarget | null,
) {
  return withRendererState(renderer, () => {
    renderer.setRenderTarget(target);
    return renderer.compileAsync(scene, camera);
  });
}
