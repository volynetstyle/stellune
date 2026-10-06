import * as THREE from 'three';
import { Refraction } from 'astronomy-engine';
import type { ObservedRadiator } from '../observation/model';
import { createPointMaterial } from './radiance';
import { createSurfacePhotometry } from '../observation/surfacePhotometry';
import { earthshineIrradiance } from '../observation/earthshine';
import { magnitudeToVBandIrradiance } from '../observation/radiometry';
import { transportShader } from './lighting';
import { packSpectrum } from './physicalSky';
import { sphereMayOcclude } from '../observation/occlusion';
import analyticBodyVertex from './shaders/analytic-body.vert.glsl?raw';
import analyticBodyFragment from './shaders/analytic-body.frag.glsl?raw';

export interface AnalyticBody {
  group: THREE.Group;
  disk: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  point: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  photometryStats: { integrations: number; textureProjections: number };
  loadAlbedo(): void;
  update(
    radiator: ObservedRadiator,
    camera: THREE.PerspectiveCamera,
    height: number,
    atmosphere: boolean,
  ): void;
}
export function createAnalyticBody(radiator: ObservedRadiator): AnalyticBody {
  const blockerCapacity = Math.max(1, radiator.occluders.length);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      radiusPixels: { value: 1 },
      secondaryLight: { value: new THREE.Vector3(0, 0, 1) },
      secondaryRadiance: { value: 0 },
      bodyDirection: { value: new THREE.Vector3() },
      bodyTransportDirection: { value: new THREE.Vector3() },
      bodyRight: { value: new THREE.Vector3() },
      bodyUp: { value: new THREE.Vector3() },
      bodyAngularRadius: { value: 1 },
      verticalScale: { value: 1 },
      poleRotation: { value: new THREE.Vector2(1, 0) },
      light: { value: new THREE.Vector3(0, 0, 1) },
      radiance: { value: 1 },
      resolved: { value: 1 },
      sourceCenter: { value: new THREE.Vector3() },
      sourceRadius: { value: 1 },
      observerCenter: { value: new THREE.Vector3() },
      blockers: {
        value: Array.from({ length: blockerCapacity }, () => new THREE.Vector4()),
      },
      blockerCount: { value: 0 },
      emissive: { value: radiator.shape.surface === 'emissive' ? 1 : 0 },
      scatteringLaw: {
        value: radiator.shape.surface === 'lommel-seeliger' ? 1 : 0,
      },
      albedo: { value: null },
      hasAlbedo: { value: 0 },
      color: { value: new THREE.Color(radiator.geometry.color) },
      sourceTransportSpectrum: { value: packSpectrum(radiator.spectralIrradiance.values) },
      skyRadiance: { value: null },
      viewportSize: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: analyticBodyVertex,
    fragmentShader:
      transportShader +
      analyticBodyFragment.replaceAll('__BLOCKER_CAPACITY__', String(blockerCapacity)),
  });
  let closed = false;
  let albedoPixels: ImageData | null = null;
  let albedoStarted = false;
  function loadAlbedo() {
    if (closed || albedoStarted || !radiator.shape.albedoMap) return;
    albedoStarted = true;
    const acceptTexture = (texture: THREE.Texture, bitmap?: ImageBitmap) => {
      if (closed) {
        texture.dispose();
        bitmap?.close();
        return;
      }
      if (bitmap) texture.addEventListener('dispose', () => bitmap.close());
      texture.colorSpace = THREE.SRGBColorSpace;
      const image = texture.image as HTMLImageElement | ImageBitmap;
      const sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = image.width;
      sampleCanvas.height = image.height;
      const context = sampleCanvas.getContext('2d', {
        willReadFrequently: true,
      });
      if (context) {
        // ImageBitmap is flipped for GPU upload; restore source orientation
        // for the CPU surface-photometry samples.
        if (bitmap) context.setTransform(1, 0, 0, -1, 0, image.height);
        context.drawImage(image, 0, 0);
        albedoPixels = context.getImageData(0, 0, image.width, image.height);
      }
      material.uniforms['albedo']!.value = texture;
      material.uniforms['hasAlbedo']!.value = 1;
    };
    const fallback = () => {
      if (closed) return;
      new THREE.TextureLoader().load(radiator.shape.albedoMap!, acceptTexture, undefined, () => {
        /* Neutral photometric surface remains available offline. */
      });
    };
    if (typeof createImageBitmap === 'function') {
      new THREE.ImageBitmapLoader()
        .setOptions({
          imageOrientation: 'flipY',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        })
        .load(
          radiator.shape.albedoMap,
          (bitmap) => {
            const texture = new THREE.Texture(bitmap);
            texture.needsUpdate = true;
            acceptTexture(texture, bitmap);
          },
          undefined,
          fallback,
        );
    } else fallback();
  }
  material.addEventListener('dispose', () => {
    closed = true;
  });
  const disk = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  const pointGeometry = new THREE.BufferGeometry();
  pointGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  pointGeometry.setAttribute('flux', new THREE.Float32BufferAttribute([radiator.irradiance], 1));
  for (let group = 0; group < 3; group++)
    pointGeometry.setAttribute(
      `spectrum${group}`,
      new THREE.Float32BufferAttribute(
        radiator.spectralIrradiance.values
          .slice(group * 4, group * 4 + 4)
          .map((value) => value / Math.max(1e-30, radiator.irradiance)),
        4,
      ),
    );
  pointGeometry.setAttribute(
    'magnitude',
    new THREE.Float32BufferAttribute([radiator.geometry.magnitude], 1),
  );
  const color = new THREE.Color(radiator.geometry.color);
  const colorLuminance = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  pointGeometry.setAttribute(
    'sourceColor',
    new THREE.Float32BufferAttribute(
      [color.r / colorLuminance, color.g / colorLuminance, color.b / colorLuminance],
      3,
    ),
  );
  const photometry = createSurfacePhotometry(radiator.shape.surface, colorLuminance);
  const photometrySample = { average: 1, surfaceAverage: 1 };
  const point = new THREE.Points(pointGeometry, createPointMaterial());
  point.material.uniforms['refraction']!.value = 0;
  point.material.uniforms['scintillation']!.value = 0;
  point.frustumCulled = false;
  const group = new THREE.Group();
  group.add(disk, point);
  disk.renderOrder = -30;
  point.renderOrder = -30;
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const toward = new THREE.Vector3();
  const center = new THREE.Vector3();
  const lightVector = new THREE.Vector3();
  const poleVector = new THREE.Vector3();
  const converted = new THREE.Vector3();
  const earthToSun = new THREE.Vector3();
  const earthToMoon = new THREE.Vector3();
  const observerOrigin = { x: 0, y: 0, z: 0 };
  let previousRadiator: ObservedRadiator | null = null;
  let previousFov = NaN,
    previousHeight = NaN,
    previousAtmosphere = false;
  let previousPixels: ImageData | null = null;

  function convert(v: THREE.Vector3, radiusAu: number) {
    return v.set(v.dot(right), v.dot(up), v.dot(toward)).divideScalar(radiusAu);
  }
  return { group, disk, point, update, loadAlbedo, photometryStats: photometry.stats };

  function update(
    r: ObservedRadiator,
    camera: THREE.PerspectiveCamera,
    height: number,
    atmosphere: boolean,
  ) {
    if (
      previousRadiator === r &&
      previousFov === camera.fov &&
      previousHeight === height &&
      previousAtmosphere === atmosphere &&
      previousPixels === albedoPixels
    )
      return;
    previousRadiator = r;
    previousFov = camera.fov;
    previousHeight = height;
    previousAtmosphere = atmosphere;
    previousPixels = albedoPixels;
    const radiusPixels =
      (r.geometry.angularRadius * height) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const resolved = THREE.MathUtils.smoothstep(radiusPixels, 0.3, 1.5);
    group.position.copy(r.direction).multiplyScalar(1000);
    material.uniforms['bodyTransportDirection']!.value.copy(r.physicalCenter).normalize();
    const angularScale = Math.tan(r.geometry.angularRadius) * 1000;
    disk.scale.setScalar(angularScale);
    const physicalAltitude =
      (Math.atan2(r.physicalCenter.y, Math.hypot(r.physicalCenter.x, r.physicalCenter.z)) * 180) /
      Math.PI;
    const radiusDegrees = (r.geometry.angularRadius * 180) / Math.PI;
    const verticalScale =
      atmosphere && Math.abs(physicalAltitude) < 15
        ? Math.max(
            0.5,
            Math.min(
              1,
              1 +
                (Refraction('normal', physicalAltitude + radiusDegrees) -
                  Refraction('normal', physicalAltitude - radiusDegrees)) /
                  (2 * radiusDegrees),
            ),
          )
        : 1;
    disk.scale.y *= verticalScale;
    material.uniforms['verticalScale']!.value = verticalScale;
    // Tangent basis belongs to the observed direction, independent of screen position.
    disk.up.set(0, 1, 0);
    disk.lookAt(0, 0, 0);
    right.set(1, 0, 0).applyQuaternion(disk.quaternion);
    up.set(0, 1, 0).applyQuaternion(disk.quaternion);
    toward.set(0, 0, 1).applyQuaternion(disk.quaternion);
    material.uniforms['radiusPixels']!.value = radiusPixels;
    material.uniforms['bodyDirection']!.value.copy(r.direction);
    material.uniforms['bodyRight']!.value.copy(right);
    material.uniforms['bodyUp']!.value.copy(up);
    material.uniforms['bodyAngularRadius']!.value = r.geometry.angularRadius;
    center.copy(r.physicalCenter);
    lightVector.copy(r.incomingLight.center).sub(center).normalize();
    const light = material.uniforms['light']!.value as THREE.Vector3;
    light.set(lightVector.dot(right), lightVector.dot(up), lightVector.dot(toward));
    const pole = r.shape.northPole ? poleVector.copy(r.shape.northPole) : up;
    const poleAngle = Math.atan2(pole.dot(right), pole.dot(up));
    material.uniforms['poleRotation']!.value.set(Math.cos(poleAngle), Math.sin(poleAngle));
    material.uniforms['sourceCenter']!.value.copy(
      convert(converted.copy(r.incomingLight.center).sub(center), r.shape.radiusAu),
    );
    material.uniforms['observerCenter']!.value.copy(
      convert(converted.copy(center).negate(), r.shape.radiusAu),
    );
    material.uniforms['sourceRadius']!.value = r.incomingLight.radius / r.shape.radiusAu;
    const blockers = material.uniforms['blockers']!.value as THREE.Vector4[];
    let blockerCount = 0;
    for (const blocker of r.occluders) {
      const illumination =
        r.shape.surface !== 'emissive' &&
        sphereMayOcclude(r.physicalCenter, r.incomingLight, blocker, r.shape.radiusAu);
      const occultation = sphereMayOcclude(
        observerOrigin,
        { center: r.physicalCenter, radius: r.shape.radiusAu },
        blocker,
      );
      if (!illumination && !occultation) continue;
      const v = convert(converted.copy(blocker.center).sub(center), r.shape.radiusAu);
      blockers[blockerCount++]!.set(v.x, v.y, v.z, blocker.radius / r.shape.radiusAu);
    }
    material.uniforms['blockerCount']!.value = blockerCount;
    const spectralValues = r.spectralIrradiance.values;
    const sourceSpectrum = material.uniforms['sourceTransportSpectrum']!.value as THREE.Vector4[];
    const irradianceScale = Math.max(1e-30, r.irradiance);
    for (let group = 0; group < 3; group++) {
      const offset = group * 4;
      const s0 = spectralValues[offset]!;
      const s1 = spectralValues[offset + 1]!;
      const s2 = spectralValues[offset + 2]!;
      const s3 = spectralValues[offset + 3]!;
      sourceSpectrum[group]!.set(s0, s1, s2, s3);
      const spectrum = pointGeometry.getAttribute(`spectrum${group}`);
      const values = spectrum.array as Float32Array;
      const v0 = s0 / irradianceScale;
      const v1 = s1 / irradianceScale;
      const v2 = s2 / irradianceScale;
      const v3 = s3 / irradianceScale;
      if (
        Math.fround(v0) !== values[0] ||
        Math.fround(v1) !== values[1] ||
        Math.fround(v2) !== values[2] ||
        Math.fround(v3) !== values[3]
      ) {
        spectrum.setXYZW(0, v0, v1, v2, v3);
        spectrum.needsUpdate = true;
      }
    }
    const { average, surfaceAverage } = photometry.sample(
      light,
      poleAngle,
      albedoPixels,
      photometrySample,
    );
    material.uniforms['radiance']!.value =
      r.irradiance / (Math.PI * r.geometry.angularRadius * r.geometry.angularRadius * average);
    let secondaryFlux = 0;
    material.uniforms['secondaryRadiance']!.value = 0;
    if (r.shape.surface === 'lommel-seeliger' && r.occluders[0]) {
      const earth = r.occluders[0];
      earthToSun.copy(r.incomingLight.center).sub(earth.center);
      earthToMoon.copy(r.physicalCenter).sub(earth.center);
      const earthDistance = earthToMoon.length();
      const earthLight = earthshineIrradiance(
        magnitudeToVBandIrradiance(-26.74) / earthToSun.lengthSq(),
        earth.radius,
        earthDistance,
        earthToSun.normalize().dot(earthToMoon.normalize()),
      );
      const secondary = (earthLight * 0.072) / Math.PI;
      material.uniforms['secondaryRadiance']!.value = secondary / surfaceAverage;
      earthToMoon.negate();
      material.uniforms['secondaryLight']!.value.set(
        earthToMoon.dot(right),
        earthToMoon.dot(up),
        earthToMoon.dot(toward),
      );
      secondaryFlux = (2 / 3) * secondary * Math.PI * r.geometry.angularRadius ** 2;
    }
    material.uniforms['resolved']!.value = resolved;
    point.material.uniforms['pointWeight']!.value = (1 - resolved) * r.visibility;
    const flux = pointGeometry.getAttribute('flux'),
      magnitude = pointGeometry.getAttribute('magnitude');
    if (flux.getX(0) !== Math.fround(r.irradiance + secondaryFlux)) {
      flux.setX(0, r.irradiance + secondaryFlux);
      flux.needsUpdate = true;
    }
    if (magnitude.getX(0) !== Math.fround(r.geometry.magnitude)) {
      magnitude.setX(0, r.geometry.magnitude);
      magnitude.needsUpdate = true;
    }
    disk.visible = resolved > 0.001;
    point.visible = resolved < 0.999;
  }
}
