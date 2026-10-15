import * as THREE from 'three';
import { stars } from '../data/catalogs/stars.ts';
import { starDirection } from '../science/astronomy/stars.ts';
import { magnitudeToVBandIrradiance } from '../science/radiometry/photometric.ts';

import atmosphereVertex from './shaders/atmosphere.vert.glsl?raw';
import skyModel from './shaders/sky-model.glsl?raw';
import colorFragment from './shaders/sky-color.frag.glsl?raw';
import displayVertex from './shaders/display.vert.glsl?raw';

import { daylightChromaticity } from '../science/atmosphere/models/daylight.ts';
import type { ObservationFrame } from '../observation/pipeline/model.ts';
/** Production sky uses spectral transport; the analytic model below is a reference backend. */
export { createAtmosphere } from './physicalSky.ts';

/** Legacy empirical backend, retained for reference comparisons only. */
export function createLegacyAtmosphere() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      sunDirection: { value: new THREE.Vector3(0, 1, 0) },
      moonDirection: { value: new THREE.Vector3(0, -1, 0) },
      colorSunDirection: { value: new THREE.Vector3(0, 1, 0) },
      solarTerms: { value: new THREE.Vector4() },
      lunarTerms: { value: new THREE.Vector3() },
      perezX: { value: new THREE.Vector4() },
      perezY: { value: new THREE.Vector4() },
      perezE: { value: new THREE.Vector2() },
      chromaticityScale: { value: new THREE.Vector2() },
      skyColor: { value: null },
      skyColorWeight: { value: 0 },
      enabled: { value: 1 },
    },
    vertexShader: atmosphereVertex,
    fragmentShader:
      skyModel +
      'varying vec3 direction; void main() { gl_FragColor = vec4(skyRadiance(direction), 1.0); }',
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), material);
  mesh.renderOrder = -100;
  // Spherical single scattering supplies twilight colour in a small angular LUT.
  // Its cost is independent of viewport pixels and camera movement.
  const colorTarget = new THREE.WebGLRenderTarget(256, 128, {
    type: THREE.FloatType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
  });
  const colorMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      sunDirection: material.uniforms['sunDirection']!,
      sunVisibility: { value: 1 },
      sunAngularRadius: { value: 0.00465 },
      solarIrradiance: { value: 1 },
      enabled: { value: 1 },
      observerHeight: { value: 0.179 },
    },
    vertexShader: displayVertex,
    fragmentShader: colorFragment,
  });
  const colorScene = new THREE.Scene(),
    colorCamera = new THREE.Camera();
  const colorGeometry = new THREE.PlaneGeometry(2, 2);
  colorScene.add(new THREE.Mesh(colorGeometry, colorMaterial));
  material.uniforms['skyColor']!.value = colorTarget.texture;
  return {
    mesh,
    material,
    renderColor(renderer: THREE.WebGLRenderer) {
      if (material.uniforms['skyColorWeight']!.value <= 0) return;
      renderer.setRenderTarget(colorTarget);
      renderer.render(colorScene, colorCamera);
    },
    disposeColor() {
      colorGeometry.dispose();
      colorMaterial.dispose();
      colorTarget.dispose();
    },
    update(frame: ObservationFrame, extinction: number, enabled: boolean) {
      const sun = frame.radiators[0]!,
        moon = frame.radiators[1]!;
      const u = material.uniforms;
      const solar = (u['sunDirection']!.value as THREE.Vector3)
        .copy(sun.physicalCenter)
        .normalize();
      const lunar = (u['moonDirection']!.value as THREE.Vector3)
        .copy(moon.physicalCenter)
        .normalize();
      const colorSun = (u['colorSunDirection']!.value as THREE.Vector3).set(
        solar.x,
        Math.max(0, solar.y),
        solar.z,
      );
      if (colorSun.lengthSq() < 1e-12) colorSun.set(0, 0, 1);
      else colorSun.normalize();
      const attenuation = (mu: number) =>
        Math.exp(
          (-0.921034037 * extinction) / (Math.max(0, mu) + 0.025 * Math.exp(-11 * Math.max(0, mu))),
        );
      u['solarTerms']!.value.set(
        attenuation(solar.y),
        -6.724 + 22.918312 * Math.asin(solar.y),
        (frame.solarVisibility * sun.irradiance) / magnitudeToVBandIrradiance(-26.74),
        extinction,
      );
      u['lunarTerms']!.value.set(
        attenuation(lunar.y),
        10 ** (-0.4 * (moon.geometry.magnitude + 54.32)) *
          Math.max(0, Math.min(1, (Math.asin(lunar.y) * 180) / Math.PI / 15)) *
          moon.visibility,
        1e-13 + 0.3e-13 * Math.cos(0.57118 * (frame.date.getUTCFullYear() - 1992)),
      );
      const chromaticity = daylightChromaticity(colorSun.y);
      u['skyColorWeight']!.value = enabled
        ? (1 - THREE.MathUtils.smoothstep(solar.y, 0, Math.sin((10 * Math.PI) / 180))) *
          THREE.MathUtils.smoothstep(solar.y, -0.21, -0.16)
        : 0;
      u['perezX']!.value.fromArray(chromaticity.x);
      u['perezY']!.value.fromArray(chromaticity.y);
      u['perezE']!.value.fromArray(chromaticity.e);
      u['chromaticityScale']!.value.fromArray(chromaticity.scale);
      u['enabled']!.value = enabled ? 1 : 0;
      colorMaterial.uniforms['observerHeight']!.value = Math.max(
        0,
        frame.location.elevation / 1000,
      );
      colorMaterial.uniforms['sunAngularRadius']!.value = sun.geometry.angularRadius;
    },
  };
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
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('magnitude', new THREE.BufferAttribute(magnitude, 1));
  geometry.setAttribute('bv', new THREE.BufferAttribute(bv, 1));
  return geometry;
}
