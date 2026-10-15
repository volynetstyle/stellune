import * as THREE from 'three';
import shader from './shaders/transport.glsl?raw';
import { SPECTRAL_RESPONSE_WEIGHTS } from '../science/photometry/response.ts';
import { solarSpectrum } from '../science/radiometry/sources.ts';
import { packSpectrum } from './physicalSky.ts';
import type { createTransmittanceLut } from './transmittance.ts';
import { PLANET_RADIUS_KM, ATMOSPHERE_HEIGHT_KM } from '../science/atmosphere/models/state.ts';

/** Shared uniform identity keeps source/galaxy extinction consistent. */
export function createLightingUniforms(
  elevationM: number,
  transmission: ReturnType<typeof createTransmittanceLut>,
) {
  return {
    transportEnabled: { value: 1 },
    ...transmission.uniforms,
    observerRadius: {
      value: PLANET_RADIUS_KM + Math.max(0, Math.min(ATMOSPHERE_HEIGHT_KM, elevationM / 1000)),
    },
    planetRadius: { value: PLANET_RADIUS_KM },
    atmosphereHeight: { value: ATMOSPHERE_HEIGHT_KM },
    transportCloudDepth: { value: 0 },
    transportWeights: {
      value: SPECTRAL_RESPONSE_WEIGHTS.map((weights) => new THREE.Vector4(...weights)),
    },
    sourceTransportSpectrum: { value: packSpectrum(solarSpectrum(1).values) },
  };
}
export function bindLighting(
  material: THREE.ShaderMaterial,
  uniforms: ReturnType<typeof createLightingUniforms>,
) {
  const { sourceTransportSpectrum, ...shared } = uniforms;
  Object.assign(material.uniforms, shared);
  material.uniforms['sourceTransportSpectrum'] ??= sourceTransportSpectrum;
}
export { shader as transportShader };
