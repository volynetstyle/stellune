import * as THREE from 'three';
import type { GpuTimer } from './gpu/timer.ts';
import { withRendererState } from '../adapters/three/rendererState.ts';
import { compilePass } from './warmup.ts';
import { compileOpticalAtmosphere } from '../science/atmosphere/models/optical.ts';
import {
  DEFAULT_ATMOSPHERE_OPTICAL_STATE,
  transmittanceStateKey,
  PLANET_RADIUS_KM,
  ATMOSPHERE_HEIGHT_KM,
} from '../science/atmosphere/models/state.ts';
import type { AtmosphereOpticalState } from '../science/atmosphere/models/state.ts';
import { SPECTRAL_WAVELENGTHS_NM } from '../science/radiometry/spectrum.ts';
import library from './shaders/spectral-atmosphere.glsl?raw';
import fragment from './shaders/transmittance.frag.glsl?raw';
import vertex from './shaders/display.vert.glsl?raw';

export function opticalUniforms(state: AtmosphereOpticalState) {
  const atmosphere = compileOpticalAtmosphere(state);
  const coefficients = SPECTRAL_WAVELENGTHS_NM.map(atmosphere.coefficients);
  const pack = (key: keyof (typeof coefficients)[number]) =>
    [0, 1, 2].map(
      (group) =>
        new THREE.Vector4(
          ...(coefficients.slice(group * 4, group * 4 + 4).map((b) => b[key]) as [
            number,
            number,
            number,
            number,
          ]),
        ),
    );
  return {
    planetRadius: { value: PLANET_RADIUS_KM },
    atmosphereHeight: { value: ATMOSPHERE_HEIGHT_KM },
    molecularScaleHeight: { value: atmosphere.molecularScaleHeightKm },
    aerosolScaleHeight: { value: state.aerosolScaleHeightKm },
    aerosolAlbedo: { value: pack('singleScatteringAlbedo') },
    aerosolG: { value: pack('asymmetry') },
    betaRayleigh: { value: pack('rayleighKmInverse') },
    betaAerosol: { value: pack('aerosolKmInverse') },
    betaOzone: { value: pack('ozoneKmInverse') },
  };
}

/** Three 256x64 RGBA16F textures. Rendering is lazy and cached by extinction dependencies. */
export function createTransmittanceLut(
  initial: AtmosphereOpticalState = DEFAULT_ATMOSPHERE_OPTICAL_STATE,
) {
  const targets = [0, 1, 2].map(
    () =>
      new THREE.WebGLRenderTarget(256, 64, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      }),
  );
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { ...opticalUniforms(initial), spectralGroup: { value: 0 } },
    vertexShader: vertex,
    fragmentShader: library + fragment,
  });
  const geometry = new THREE.PlaneGeometry(2, 2);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const camera = new THREE.Camera();
  let key = transmittanceStateKey(initial),
    dirty = true;
  return {
    targets,
    compile(renderer: THREE.WebGLRenderer) {
      return compilePass(renderer, scene, camera, targets[0]!);
    },
    uniforms: {
      transmittance0: { value: targets[0]!.texture },
      transmittance1: { value: targets[1]!.texture },
      transmittance2: { value: targets[2]!.texture },
    },
    update(state: AtmosphereOpticalState) {
      const uniforms = opticalUniforms(state);
      const nextKey = transmittanceStateKey(state);
      if (key === nextKey) return false;
      Object.assign(material.uniforms, uniforms);
      key = nextKey;
      dirty = true;
      return true;
    },
    render(renderer: THREE.WebGLRenderer, timer?: GpuTimer) {
      if (!dirty) return false;
      const query = timer?.begin('atmosphere-transmittance') ?? null;
      withRendererState(renderer, () => {
        targets.forEach((target, group) => {
          material.uniforms['spectralGroup']!.value = group;
          renderer.setRenderTarget(target);
          renderer.render(scene, camera);
        });
        dirty = false;
      });
      timer?.end(query);
      return true;
    },
    dispose() {
      targets.forEach((target) => target.dispose());
      material.dispose();
      geometry.dispose();
    },
  };
}

export { library as spectralAtmosphereShader };
