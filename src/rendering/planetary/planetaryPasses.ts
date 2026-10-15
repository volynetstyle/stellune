import * as THREE from 'three';
import type { PlanetAsset } from '../../science/planetary/types.ts';
import { packSpectrum } from '../physicalSky.ts';
import { CAPACITY } from './planetaryUniforms.ts';
import vertex from '../shaders/display.vert.glsl?raw';
import bodyVertex from '../shaders/analytic-body.vert.glsl?raw';
import geometryShader from '../shaders/planet-geometry.glsl?raw';
import brdfShader from '../shaders/planet-brdf.glsl?raw';
import mediumShader from '../shaders/planet-medium.glsl?raw';
import ringShader from '../shaders/planet-rings.glsl?raw';
import radianceShader from '../shaders/planet-radiance.frag.glsl?raw';
import transmissionShader from '../shaders/planet-transmission.frag.glsl?raw';
import scatteringShader from '../shaders/planet-scattering.frag.glsl?raw';
import reductionShader from '../shaders/planet-reduce.frag.glsl?raw';
import planetshineShader from '../shaders/planetshine.frag.glsl?raw';
const common = geometryShader + mediumShader;
export function createPlanetPasses(
  uniforms: Record<string, THREE.IUniform>,
  placeholder: THREE.Texture,
) {
  const common = geometryShader + mediumShader;
  const primaryMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: bodyVertex,
    fragmentShader:
      common +
      brdfShader +
      ringShader +
      radianceShader.replaceAll('__BLOCKER_CAPACITY__', String(CAPACITY)),
  });
  const transmissionMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms,
    vertexShader: vertex,
    fragmentShader: common + transmissionShader,
  });
  const scatteringMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms,
    vertexShader: vertex,
    fragmentShader: common + scatteringShader,
  });
  const reductionMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      inputField: { value: placeholder },
      inputSize: { value: new THREE.Vector2(16, 16) },
    },
    vertexShader: vertex,
    fragmentShader: reductionShader,
  });
  const shineMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      reflectorCenter: { value: new THREE.Vector3() },
      reflectorRadius: { value: 1 },
      sunCenter: uniforms['solarCenter']!,
      incidentSpectrum: uniforms['solarBands']!,
      reflectorAlbedo: { value: packSpectrum(Array<number>(12).fill(0.3)) },
      spectralGroup: { value: 0 },
    },
    vertexShader: vertex,
    fragmentShader: planetshineShader,
  });
  const passScene = new THREE.Scene(),
    passGeometry = new THREE.PlaneGeometry(2, 2),
    quad = new THREE.Mesh(passGeometry, primaryMaterial),
    passCamera = new THREE.Camera();
  passScene.add(quad);
  return {
    primaryMaterial,
    transmissionMaterial,
    scatteringMaterial,
    reductionMaterial,
    shineMaterial,
    passScene,
    passGeometry,
    quad,
    passCamera,
  };
}
export function specializePlanetMaterial(
  material: THREE.ShaderMaterial,
  asset: PlanetAsset,
  terrain: boolean,
) {
  const features = {
    hasHeight: terrain ? 1 : 0,
    hasRings: asset.rings ? 1 : 0,
    solidSurface: asset.kind === 'surface' ? 1 : 0,
    hasPhysicalField:
      asset.kind === 'surface' &&
      (asset.reflectance.field ||
        (asset.reflectance.model.kind === 'ross-li' && asset.reflectance.model.parameters))
        ? 1
        : 0,
    hasOceanMask: asset.kind === 'surface' && asset.reflectance.oceanMask ? 1 : 0,
    hasCloudState:
      asset.clouds?.epochs.length ||
      asset.atmosphere?.layers.some((layer) => layer.state?.epochs.length)
        ? 1
        : 0,
    multipleEnabled: (asset.atmosphere?.scatteringOrders ?? 0) > 0 ? 1 : 0,
  };
  let shader =
    common +
    brdfShader +
    ringShader +
    radianceShader.replaceAll('__BLOCKER_CAPACITY__', String(CAPACITY));
  for (const [name, value] of Object.entries(features))
    shader = shader.replace(
      'uniform float ' + name + ';',
      'const float ' + name + ' = ' + value + '.0;',
    );
  shader = shader.replace(
    'uniform int layerCount;',
    'const int layerCount = ' + (asset.atmosphere?.layers.length ?? 0) + ';',
  );
  const kind =
    asset.kind === 'surface'
      ? { lambert: 0, hapke: 1, 'ross-li': 2, ocean: 3 }[asset.reflectance.model.kind]
      : 0;
  shader = shader.replace('uniform int materialKind;', `const int materialKind = ${kind};`);
  if (material.fragmentShader !== shader) {
    material.fragmentShader = shader;
    material.needsUpdate = true;
  }
}
