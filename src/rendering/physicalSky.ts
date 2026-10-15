import * as THREE from 'three';
import type { GpuTimer } from './gpu/timer.ts';
import { prepareProjection } from './camera/projection.ts';
import { withRendererState } from '../adapters/three/rendererState.ts';
import { compilePass } from './warmup.ts';
import type { ObservationFrame } from '../observation/pipeline/model.ts';
import { createObservationEnvironment } from '../observation/environment/state.ts';
import type { ObservationEnvironment } from '../observation/environment/state.ts';
import { scatteringStateKey } from '../science/atmosphere/models/state.ts';
import { SPECTRAL_RESPONSE_WEIGHTS } from '../science/photometry/response.ts';
import {
  createTransmittanceLut,
  opticalUniforms,
  spectralAtmosphereShader,
} from './transmittance.ts';
import atmosphereVertex from './shaders/atmosphere.vert.glsl?raw';
import atmosphereFragment from './shaders/atmosphere.frag.glsl?raw';
import skyViewFragment from './shaders/sky-view.frag.glsl?raw';
import multiFragment from './shaders/multiscatter.frag.glsl?raw';
import vertex from './shaders/display.vert.glsl?raw';

export const packSpectrum = (values: readonly number[]) =>
  [0, 1, 2].map(
    (group) =>
      new THREE.Vector4(
        ...(values.slice(group * 4, group * 4 + 4) as [number, number, number, number]),
      ),
  );

/** Spectral transport -> XYZ/scotopic SkyView -> one lookup on the dome. */
export function createAtmosphere(options: { multipleScattering?: boolean } = {}) {
  let environment = createObservationEnvironment();
  const transmission = createTransmittanceLut(environment.atmosphere);
  const multiTargets = [0, 1, 2].map(
    () =>
      new THREE.WebGLRenderTarget(32, 32, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      }),
  );
  // XYZ radiometric values are small at night. Float32 avoids half-float underflow.
  const skyTarget = new THREE.WebGLRenderTarget(256, 128, {
    type: THREE.FloatType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
  });
  const optical = opticalUniforms(environment.atmosphere);
  const multiMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...optical,
      ...transmission.uniforms,
      spectralGroup: { value: 0 },
      directionCount: { value: 8 },
      rayStepCount: { value: 32 },
      groundSpectrum: { value: packSpectrum(environment.atmosphere.groundAlbedo.values) },
    },
    vertexShader: vertex,
    fragmentShader: spectralAtmosphereShader + multiFragment,
  });
  const skyMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...optical,
      ...transmission.uniforms,
      multiScatter0: { value: multiTargets[0]!.texture },
      multiScatter1: { value: multiTargets[1]!.texture },
      multiScatter2: { value: multiTargets[2]!.texture },
      enabled: { value: 1 },
      viewStepCount: { value: 48 },
      multipleScatteringEnabled: { value: options.multipleScattering === false ? 0 : 1 },
      observerHeight: { value: 0 },
      sourceDirection: { value: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0)] },
      sourceRadius: { value: [0.00465, 0.00465] },
      sourceSpectrum: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      lunarFlux0: { value: null },
      lunarFlux1: { value: null },
      lunarFlux2: { value: null },
      lunarFluxScale: { value: 0 },
      lunarFieldEnabled: { value: 0 },
      responseWeights: {
        value: SPECTRAL_RESPONSE_WEIGHTS.map((weights) => new THREE.Vector4(...weights)),
      },
      airglowSpectrum: { value: packSpectrum(environment.naturalSky.airglow.values) },
      externalSpectrum: { value: packSpectrum(environment.naturalSky.integratedStarlight.values) },
      zodiacalSpectrum: { value: packSpectrum(environment.naturalSky.zodiacal.values) },
      cloudOpticalDepth: { value: 0 },
      lightPollutionRadiance: { value: 0 },
    },
    vertexShader: vertex,
    fragmentShader: spectralAtmosphereShader + skyViewFragment,
  });
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    uniforms: { skyView: { value: skyTarget.texture } },
    vertexShader: atmosphereVertex,
    fragmentShader: atmosphereFragment,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.renderOrder = -100;
  prepareProjection(mesh);
  const geometry = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.Mesh(geometry, skyMaterial),
    scene = new THREE.Scene(),
    camera = new THREE.Camera();
  scene.add(quad);
  let multiDirty = true,
    skyDirty = true;
  let lunarRevision = -1;
  let lunarScale = NaN;
  const renderStats = { transmittance: 0, multiScattering: 0, skyView: 0 };
  return {
    renderStats,
    mesh,
    compile(renderer: THREE.WebGLRenderer) {
      try {
        quad.material = multiMaterial;
        const multi = compilePass(renderer, scene, camera, multiTargets[0]!);
        quad.material = skyMaterial;
        return Promise.all([
          transmission.compile(renderer),
          multi,
          compilePass(renderer, scene, camera, skyTarget),
        ]);
      } finally {
        quad.material = skyMaterial;
      }
    },
    /** Exposed for explicit reference readback only, never used in the frame loop. */
    multiTargets,
    inspectSky(renderer: THREE.WebGLRenderer, x: number, y: number) {
      const pixels = new Float32Array(4);
      renderer.readRenderTargetPixels(skyTarget, x, y, 1, 1, pixels);
      return [...pixels];
    },
    material,
    skyView: skyTarget.texture,
    setLunarFlux(field: { textures: THREE.Texture[]; solidAngleScale: number; revision: number }) {
      if (field.revision === lunarRevision && field.solidAngleScale === lunarScale) return;
      lunarRevision = field.revision;
      lunarScale = field.solidAngleScale;
      for (let g = 0; g < 3; g++) skyMaterial.uniforms[`lunarFlux${g}`]!.value = field.textures[g];
      skyMaterial.uniforms['lunarFluxScale']!.value = field.solidAngleScale;
      skyMaterial.uniforms['lunarFieldEnabled']!.value = field.revision > 0 ? 1 : 0;
      skyDirty = true;
    },
    transmission,
    setEnvironment(next: ObservationEnvironment) {
      const snapshot = createObservationEnvironment(next);
      const previous = environment;
      environment = snapshot;
      const optical = opticalUniforms(snapshot.atmosphere);
      Object.assign(multiMaterial.uniforms, optical);
      Object.assign(skyMaterial.uniforms, optical);
      transmission.update(snapshot.atmosphere);
      multiDirty ||=
        scatteringStateKey(previous.atmosphere) !== scatteringStateKey(snapshot.atmosphere);
      multiMaterial.uniforms['groundSpectrum']!.value = packSpectrum(
        snapshot.atmosphere.groundAlbedo.values,
      );
      skyMaterial.uniforms['airglowSpectrum']!.value = packSpectrum(
        snapshot.naturalSky.airglow.values,
      );
      skyMaterial.uniforms['externalSpectrum']!.value = packSpectrum(
        snapshot.naturalSky.integratedStarlight.values,
      );
      skyMaterial.uniforms['zodiacalSpectrum']!.value = packSpectrum(
        snapshot.naturalSky.zodiacal.values,
      );
      skyMaterial.uniforms['cloudOpticalDepth']!.value = snapshot.clouds.opticalDepth;
      skyMaterial.uniforms['lightPollutionRadiance']!.value = snapshot.lightPollutionRadiance;
      skyDirty = true;
    },
    update(frame: ObservationFrame, enabled: boolean) {
      const sources = frame.radiators;
      const directions = skyMaterial.uniforms['sourceDirection']!.value as THREE.Vector3[];
      const radii = skyMaterial.uniforms['sourceRadius']!.value as number[];
      const spectra = skyMaterial.uniforms['sourceSpectrum']!.value as THREE.Vector4[];

      for (let sourceIndex = 0; sourceIndex < 2; sourceIndex++) {
        const source = sources[sourceIndex]!;
        directions[sourceIndex]!.copy(source.physicalCenter).normalize();
        radii[sourceIndex] = source.geometry.angularRadius;
        const values = source.spectralIrradiance.values;
        const visibility = source.visibility;
        const vectorOffset = sourceIndex * 3;

        for (let group = 0; group < 3; group++) {
          const valueOffset = group * 4;

          spectra[vectorOffset + group]!.set(
            values[valueOffset]! * visibility,
            values[valueOffset + 1]! * visibility,
            values[valueOffset + 2]! * visibility,
            values[valueOffset + 3]! * visibility,
          );
        }
      }
      skyMaterial.uniforms['observerHeight']!.value = environment.atmosphere.observerAltitudeKm;
      skyMaterial.uniforms['enabled']!.value = enabled ? 1 : 0;
      skyDirty = true;
    },
    renderColor(renderer: THREE.WebGLRenderer, timer?: GpuTimer) {
      if (transmission.render(renderer, timer)) renderStats.transmittance++;
      if (!multiDirty && !skyDirty) return;
      const query = timer?.begin('atmosphere') ?? null;
      withRendererState(renderer, () => {
        if (multiDirty) {
          quad.material = multiMaterial;
          multiTargets.forEach((target, group) => {
            multiMaterial.uniforms['spectralGroup']!.value = group;
            renderer.setRenderTarget(target);
            renderer.render(scene, camera);
          });
          multiDirty = false;
          renderStats.multiScattering++;
        }
        if (skyDirty) {
          quad.material = skyMaterial;
          renderer.setRenderTarget(skyTarget);
          renderer.render(scene, camera);
          skyDirty = false;
          renderStats.skyView++;
        }
      });
      timer?.end(query);
    },
    disposeColor() {
      transmission.dispose();
      multiTargets.forEach((target) => target.dispose());
      skyTarget.dispose();
      geometry.dispose();
      multiMaterial.dispose();
      skyMaterial.dispose();
    },
  };
}
