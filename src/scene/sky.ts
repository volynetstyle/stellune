import * as THREE from "three";
import { stars, starDirection } from "./catalog";
import { magnitudeToVBandIrradiance } from "../observation/index";
import atmosphereVertex from "./shaders/atmosphere.vert.glsl?raw";
import atmosphereFragment from "./shaders/atmosphere.frag.glsl?raw";
/**
 * Single-scattering spherical atmosphere. Distances in kilometres; output is an RGB
 * approximation to V-band radiance in W/(m² sr). Solar input uses the same photometric
 * zero point as point sources. This is a sampled single-scattering model, not a LUT.
 */
export function createAtmosphere() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      sunDirection: { value: new THREE.Vector3(0, 1, 0) },
      sunVisibility: { value: 1 },
      sunAngularRadius: { value: 0.00465 },
      solarIrradiance: { value: magnitudeToVBandIrradiance(-26.74) },
      enabled: { value: 1 },
      observerHeight: { value: 0.179 },
    },
    vertexShader: atmosphereVertex,
    fragmentShader: atmosphereFragment,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), material);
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

