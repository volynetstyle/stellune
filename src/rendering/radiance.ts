import * as THREE from 'three';
import { prepareProjection } from './camera/projection.ts';
import { kernelFootprint } from '../core/math/sampling.ts';
import { stars } from '../data/catalogs/stars.ts';
import { createCatalogGeometry } from './sky.ts';
import { magnitudeToVBandIrradiance } from '../science/radiometry/photometric.ts';
import { createOpticalPsfKernel, OPTICAL_PROFILES } from '../science/optics/psf.ts';
import { psfFwhmPixels } from './optics/sampling.ts';
import type { OpticalMode } from '../science/optics/psf.ts';
import pointSourcesVertex from './shaders/point-sources.vert.glsl?raw';
import pointSourcesFragment from './shaders/point-sources.frag.glsl?raw';
import displayVertex from './shaders/display.vert.glsl?raw';
import displayFragment from './shaders/display.frag.glsl?raw';
import { transportShader } from './lighting.ts';
import stellarPhotometry from '../data/stellar-photometry.json';

const packedBytes = Uint8Array.from(atob(stellarPhotometry.data), (char) => char.charCodeAt(0));
const packedPhotometry = new Float32Array(packedBytes.buffer);
const photometryByColorIndex = new Map<number, Float32Array>();
for (let offset = 0; offset < packedPhotometry.length; offset += stellarPhotometry.stride) {
  const row = packedPhotometry.subarray(offset, offset + stellarPhotometry.stride);
  photometryByColorIndex.set(row[0]!, row);
}

export function createPointSources(date: Date) {
  const geometry = createCatalogGeometry(date);
  const flux = new Float32Array(stars.length);
  const color = new Float32Array(stars.length * 3);
  const spectra = [0, 1, 2].map(() => new Float32Array(stars.length * 4));
  stars.forEach((star, i) => {
    flux[i] = magnitudeToVBandIrradiance(star.magnitude);
    const photometry = photometryByColorIndex.get(Math.fround(star.colorIndex))!;
    spectra.forEach((values, group) =>
      values.set(photometry.subarray(4 + group * 4, 8 + group * 4), i * 4),
    );
    color.set(photometry.subarray(1, 4), i * 3);
  });
  geometry.setAttribute('flux', new THREE.BufferAttribute(flux, 1));
  geometry.setAttribute('sourceColor', new THREE.BufferAttribute(color, 3));
  spectra.forEach((values, group) =>
    geometry.setAttribute(`spectrum${group}`, new THREE.BufferAttribute(values, 4)),
  );
  const material = createPointMaterial();
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  prepareProjection(points);
  points.renderOrder = -50;
  return { points, material, geometry };
}

export function createPointMaterial() {
  return new THREE.ShaderMaterial({
    defines: { SPECTRAL_PSF_ENABLED: 0 },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      psf: { value: null },
      psfSize: { value: 32 },
      pixelOmega: { value: 0.000001 },
      limitingMagnitude: { value: 6.5 },
      atmosphere: { value: 1 },
      ground: { value: 1 },
      opacity: { value: 1 },
      simulationTime: { value: 0 },
      pointWeight: { value: 1 },
      refraction: { value: 1 },
      refractionScale: { value: 1 },
      scintillation: { value: 1 },
      visibilitySkyView: { value: null },
      eyeVisibility: { value: 1 },
      gpuFluxEnabled: { value: 0 },
      gpuFluxScale: { value: 1 },
      gpuFlux0: { value: null },
      gpuFlux1: { value: null },
      gpuFlux2: { value: null },
      gpuPsfEnabled: { value: 0 },
      spectralPsf0: { value: null },
      spectralPsf1: { value: null },
      spectralPsf2: { value: null },
      spectralPsfNorm0: { value: null },
      spectralPsfNorm1: { value: null },
      spectralPsfNorm2: { value: null },
    },
    vertexShader: transportShader + pointSourcesVertex,
    fragmentShader: transportShader + pointSourcesFragment,
  });
}

/** Unit-sum one-pixel kernel for the first frame, before the full optical PSF. */
export function createDefaultPsfTexture() {
  const texture = new THREE.DataTexture(
    new Float32Array([1]),
    1,
    1,
    THREE.RedFormat,
    THREE.FloatType,
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Finite pixel-integrated PSF. Wings redistribute existing flux; they add none.
 * The footprint grows with angular magnification. Above 16 pixel FWHM the point-sprite
 * sampling limit clamps the width; the finite kernel still preserves total flux.
 */
export function createPsfTexture(
  mode: OpticalMode,
  fov: number,
  height: number,
  maxFootprint = 128,
) {
  const profile = OPTICAL_PROFILES[mode];
  const { size, fwhm } = kernelFootprint(psfFwhmPixels(profile, fov, height), maxFootprint);
  const weights = new Float32Array(createOpticalPsfKernel(size, fwhm, profile.moffatBeta, mode));
  const texture = new THREE.DataTexture(weights, size, size, THREE.RedFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/** A single HDR-to-display transform for every source and medium. */
export function createDisplayPass() {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      radiance: { value: null },
      skyMeter: { value: null },
      physicalSky: { value: null },
      eyeVision: { value: 1 },
      quantizationSteps: { value: 255 },
    },
    vertexShader: displayVertex,
    fragmentShader: displayFragment,
  });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  return { scene, camera, material };
}
