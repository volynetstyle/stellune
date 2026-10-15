import { withRendererState } from '../../adapters/three/rendererState.ts';
import * as THREE from 'three';
import { kernelFootprint } from '../../core/math/sampling.ts';
import { centralPixelsPerRadian, type ProjectionKind } from '../../projection/models.ts';
import type { OpticalMode } from '../../science/optics/psf.ts';
import { OPTICAL_PROFILES } from '../../science/optics/psf.ts';
import { psfFwhmPixels } from './sampling.ts';
import { SPECTRAL_WAVELENGTHS_NM } from '../../science/radiometry/spectrum.ts';
import { packSpectrum } from '../physicalSky.ts';
import vertex from '../shaders/display.vert.glsl?raw';
import psfShader from '../shaders/optical-psf.frag.glsl?raw';
import reductionShader from '../shaders/planet-reduce.frag.glsl?raw';

/** Wavelength-dependent optical fields and flux normalization are generated/reduced on the GPU. */
export function createGpuOptics(
  renderer: THREE.WebGLRenderer,
  mode: OpticalMode,
  fov: number,
  height: number,
  maxFootprint: number,
  projection: ProjectionKind = 'perspective',
  aspect = 1,
  viewer?: number,
) {
  const profile = OPTICAL_PROFILES[mode];
  const { size } = kernelFootprint(
    psfFwhmPixels(profile, fov, height, 0.85, projection, aspect, viewer),
    maxFootprint,
  );
  const output = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.FloatType,
    count: 3,
    depthBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    glslVersion: THREE.GLSL3,
    uniforms: {
      apertureMeters: { value: profile.apertureMeters },
      aberrationArcsec: { value: profile.aberrationFwhmArcsec },
      seeingArcsec: { value: profile.seeingFwhmArcsec },
      beta: { value: profile.moffatBeta },
      pixelsPerRadian: {
        value: centralPixelsPerRadian((fov * Math.PI) / 180, height, projection, aspect, viewer),
      },
      kernelSize: { value: size },
      wingFraction: { value: mode === 'eye' ? 0.035 : mode === 'telescope' ? 0.09 : 0 },
      rayAxes: { value: mode === 'eye' ? 3 : 2 },
      wavelengths: { value: packSpectrum(SPECTRAL_WAVELENGTHS_NM) },
    },
    vertexShader: vertex,
    fragmentShader: psfShader,
  });
  const reduction = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      inputField: { value: output.textures[0] },
      inputSize: { value: new THREE.Vector2(size, size) },
    },
    vertexShader: vertex,
    fragmentShader: reductionShader,
  });
  const scene = new THREE.Scene(),
    geometry = new THREE.PlaneGeometry(2, 2),
    quad = new THREE.Mesh(geometry, material),
    camera = new THREE.Camera(),
    targets: THREE.WebGLRenderTarget[] = [],
    normalization: THREE.Texture[] = [];
  scene.add(quad);
  withRendererState(renderer, () => {
    renderer.setRenderTarget(output);
    renderer.render(scene, camera);
    quad.material = reduction;
    for (let group = 0; group < 3; group++) {
      let input = output.textures[group]!,
        dimension = size;
      while (dimension > 1) {
        dimension /= 2;
        const target = new THREE.WebGLRenderTarget(dimension, dimension, {
          type: THREE.FloatType,
          depthBuffer: false,
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
        });
        targets.push(target);
        reduction.uniforms['inputField']!.value = input;
        reduction.uniforms['inputSize']!.value.set(dimension * 2, dimension * 2);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        input = target.texture;
      }
      normalization.push(input);
    }
  });
  return {
    size,
    textures: output.textures,
    normalization,
    bind(target: THREE.ShaderMaterial) {
      if (target.defines['SPECTRAL_PSF_ENABLED'] !== 1) {
        target.defines['SPECTRAL_PSF_ENABLED'] = 1;
        target.needsUpdate = true;
      }
      target.uniforms['gpuPsfEnabled']!.value = 1;
      target.uniforms['psfSize']!.value = size;
      for (let g = 0; g < 3; g++) {
        target.uniforms[`spectralPsf${g}`]!.value = output.textures[g];
        target.uniforms[`spectralPsfNorm${g}`]!.value = normalization[g];
      }
    },
    dispose() {
      output.dispose();
      targets.forEach((t) => t.dispose());
      material.dispose();
      reduction.dispose();
      geometry.dispose();
    },
  };
}
