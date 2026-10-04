import * as THREE from "three";
import { stars, starDirection } from "./catalog";
import { magnitudeToVBandIrradiance } from "../observation/index";
import atmosphereVertex from "./shaders/atmosphere.vert.glsl?raw";
import atmosphereFragment from "./shaders/atmosphere.frag.glsl?raw";
import skyModel from "./shaders/sky-model.glsl?raw";
import { projectionShader } from "./projection";
import { transportShader } from "./lighting";
/**
 * Schaefer luminance and Preetham chromaticity on GPU, in the HDR buffer's units.
 * The 683 lm/W bridge is a photometric approximation, not full spectral transport.
 */
export function createAtmosphere() {
  const material = new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      sunDirection: { value: new THREE.Vector3(0, 1, 0) },
      moonDirection: { value: new THREE.Vector3(0, -1, 0) },
      sunVisibility: { value: 1 },
      moonVisibility: { value: 1 },
      moonMagnitude: { value: -12.73 },
      moonIrradiance: { value: magnitudeToVBandIrradiance(-12.73) },
      solarIrradiance: { value: magnitudeToVBandIrradiance(-26.74) },
      enabled: { value: 1 },
      calendar: { value: new THREE.Vector2(2026, 10) },
      observer: { value: new THREE.Vector4(0.88, 179, 15, 40) },
      turbidity: { value: 2 },
      weatherExtinction: { value: -1 },
      weatherActive: { value: 0 },
    },
    vertexShader: atmosphereVertex,
    fragmentShader: projectionShader + transportShader + skyModel + atmosphereFragment,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return { mesh, material };
}

export function createCatalogGeometry(date: Date) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(stars.length * 3);
  const magnitude = new Float32Array(stars.length);
  const bv = new Float32Array(stars.length);
  stars.forEach((star, i) => {
    const d = starDirection(star, date);
    positions.set([d.x * 6000, d.y * 6000, d.z * 6000], i * 3);
    magnitude[i] = star.magnitude;
    bv[i] = star.colorIndex;
  });
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("magnitude", new THREE.BufferAttribute(magnitude, 1));
  geometry.setAttribute("bv", new THREE.BufferAttribute(bv, 1));
  return geometry;
}
