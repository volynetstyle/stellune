import * as THREE from "three";
import type { OpticalAtmosphere } from "../observation/lighting";
import shader from "./shaders/transport.glsl?raw";

export function createLightingUniforms() {
  return {
    transportEnabled: { value: 1 },
    transportRayleigh: { value: new THREE.Vector3() },
    transportAerosol: { value: new THREE.Vector3() },
    transportGas: { value: new THREE.Vector3() },
    transportAerosolProperties: { value: new THREE.Vector2(0.93, 0.76) },
    transportClouds: { value: [0, 1, 2].map(() => new THREE.Vector4(1200, 1000, 0, 0)) },
    transportWindOffset: { value: new THREE.Vector2() },
  };
}
export type LightingUniforms = ReturnType<typeof createLightingUniforms>;
export function updateLightingUniforms(uniforms: LightingUniforms, atmosphere: OpticalAtmosphere, enabled: boolean, epochMs: number) {
  uniforms.transportEnabled.value = enabled ? 1 : 0;
  const wavelengths = [620, 550, 450];
  uniforms.transportRayleigh.value.fromArray(wavelengths.map(w => atmosphere.profile.rayleighOpticalDepth550 * atmosphere.profile.pressureRatio * (550 / w) ** 4));
  uniforms.transportAerosol.value.fromArray(wavelengths.map(w => atmosphere.profile.aerosolOpticalDepth550 * (550 / w) ** atmosphere.profile.angstromExponent));
  uniforms.transportGas.value.setScalar(atmosphere.profile.greyOpticalDepth);
  uniforms.transportAerosolProperties.value.set(atmosphere.aerosolSingleScatteringAlbedo, atmosphere.aerosolAsymmetry);
  atmosphere.clouds.forEach((c, i) => uniforms.transportClouds.value[i]!.set(c.baseM, c.thicknessM, c.cover, c.opticalDepth));
  // Fixed weather epoch anchors a reproducible field; sub-second simulation time
  // advances advection even while the camera stays still.
  const seconds = (epochMs - (atmosphere.sourceTime ?? epochMs)) / 1000;
  uniforms.transportWindOffset.value.set(atmosphere.windEastMs * seconds, -atmosphere.windNorthMs * seconds);
}
export function bindLighting(material: THREE.ShaderMaterial, uniforms: LightingUniforms) {
  Object.assign(material.uniforms, uniforms);
}
export { shader as transportShader };
