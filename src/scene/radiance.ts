import * as THREE from "three";
import { stars } from "./catalog";
import { createCatalogGeometry } from "./sky";
import {
  magnitudeToVBandIrradiance,
  bvToTemperature,
  blackbodyLinearRgb,
  createOpticalPsfKernel,
  OPTICAL_PROFILES,
  psfFwhmPixels,
} from "../observation/index";
import type { OpticalMode } from "../observation/index";
import pointSourcesVertex from "./shaders/point-sources.vert.glsl?raw";
import pointSourcesFragment from "./shaders/point-sources.frag.glsl?raw";
import displayVertex from "./shaders/display.vert.glsl?raw";
import displayFragment from "./shaders/display.frag.glsl?raw";
import { projectionShader } from "./projection";
import { transportShader } from "./lighting";

export function createPointSources(date: Date) {
  const geometry = createCatalogGeometry(date);
  const flux = new Float32Array(stars.length);
  const color = new Float32Array(stars.length * 3);
  stars.forEach((star, i) => {
    flux[i] = magnitudeToVBandIrradiance(star.magnitude);
    const rgb = blackbodyLinearRgb(
      bvToTemperature(THREE.MathUtils.clamp(star.colorIndex, -0.4, 2.5)),
    );
    const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    color.set(
      rgb.map((c) => c / Math.max(0.01, luminance)),
      i * 3,
    );
  });
  geometry.setAttribute("flux", new THREE.BufferAttribute(flux, 1));
  geometry.setAttribute("sourceColor", new THREE.BufferAttribute(color, 3));
  const material = createPointMaterial();
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -50;
  return { points, material, geometry };
}

export function createPointMaterial() {
  return new THREE.ShaderMaterial({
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
      opticalDepth: { value: new THREE.Vector3(0.115, 0.165, 0.27) },
      ground: { value: 1 },
      opacity: { value: 1 },
      simulationTime: { value: 0 },
      pointWeight: { value: 1 },
      refraction: { value: 1 },
      scintillation: { value: 1 },
      maxPointSize: { value: 128 },
      psfFwhm: { value: 1 },
    },
    vertexShader: projectionShader + transportShader + pointSourcesVertex,
    fragmentShader: pointSourcesFragment,
  });
}

/** Unit-sum one-pixel kernel for the first frame, before the full optical PSF. */
export function createDefaultPsfTexture() {
  const texture = new THREE.DataTexture(
    new Float32Array([1]), 1, 1, THREE.RedFormat, THREE.FloatType,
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
  const limit=2**Math.floor(Math.log2(Math.max(1,Math.min(128,maxFootprint))));
  // The viewer's real eye supplies ocular aberration/diffraction. In eye mode
  // simulate atmospheric seeing and the display sampling floor only.
  const angularPixels = height/(2*Math.tan(fov*Math.PI/360));
  const opticalWidth = mode === "eye" ? profile.seeingFwhmArcsec*Math.PI/(180*3600)*angularPixels : psfFwhmPixels(profile,fov,height);
  const fwhm = Math.max(1.0, Math.min(limit/8, opticalWidth));
  const size = Math.min(limit, Math.max(Math.min(32,limit), 2 ** Math.ceil(Math.log2(fwhm * 8))));
  const weights = new Float32Array(
    createOpticalPsfKernel(size, fwhm, profile.moffatBeta, mode),
  );
  const texture = new THREE.DataTexture(
    weights,
    size,
    size,
    THREE.RedFormat,
    THREE.FloatType,
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  texture.userData["fwhmPixels"] = fwhm;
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
      exposureState: { value: null },
      eyeVision: { value: 1 },
      quantizationSteps: { value: 255 },
      displayLuminance: { value: new THREE.Vector3(200, 0.1, 0.03) },
      displayGlare: { value: 1 },
      glareSources: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      glareSolidAngles: { value: new THREE.Vector2() },
    },
    vertexShader: displayVertex,
    fragmentShader: projectionShader + displayFragment,
  });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  return { scene, camera, material };
}
