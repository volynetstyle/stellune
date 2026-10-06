import * as THREE from 'three';
import shader from './shaders/transport.glsl?raw';
import { clearSkyOpticalDepth } from '../observation/lighting';

/** Shared uniform identity keeps source/galaxy extinction consistent. */
export function createLightingUniforms(elevationM: number) {
  return {
    transportEnabled: { value: 1 },
    opticalDepth: { value: new THREE.Vector3(...clearSkyOpticalDepth(elevationM)) },
  };
}
export function bindLighting(
  material: THREE.ShaderMaterial,
  uniforms: ReturnType<typeof createLightingUniforms>,
) {
  Object.assign(material.uniforms, uniforms);
}
export { shader as transportShader };
