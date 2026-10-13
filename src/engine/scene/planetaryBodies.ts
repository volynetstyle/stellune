import { withRendererState } from '../../shared/three/rendererState.ts';
import * as THREE from 'three';
import type { GpuTimer } from './gpuTimer.ts';
import { compilePass } from './warmup';
import {
  pixelsPerRadian,
  prepareProjection,
  projectDirection,
  projectionKind,
} from './projection.ts';
import { createPlanetUniforms, CAPACITY } from './planetaryUniforms';
import { createPlanetPasses, specializePlanetMaterial } from './planetaryPasses';
import { Refraction } from 'astronomy-engine';
import type { ObservedRadiator } from '../observation/model.ts';
import type { PlanetAsset, RasterField } from '../planetary/types.ts';
import { attachField } from '../planetary/data.ts';
import { validatePlanet } from '../planetary/validation.ts';
import { loadPlanetFields, loadPlanetAppearance } from '../planetary/resources.ts';
import { planetDetailLevel, planetExtentMeters } from '../planetary/detail.ts';
import { normalize, cross, length, transform, transpose, sub, scale } from '../../shared/vector.ts';
import { solarSpectrum } from '../observation/sources.ts';
import { packSpectrum } from './physicalSky';
import { createPointMaterial } from './radiance';
import { transportShader } from './lighting';
import {
  createHeightHierarchy,
  fieldMapping,
  numericTexture,
  uploadField,
} from './planetaryFields';
import type { AnalyticBody } from './analyticBodies';
import bodyVertex from './shaders/analytic-body.vert.glsl?raw';
import composeShader from './shaders/planet-compose.frag.glsl?raw';

const makeTarget = (width: number, height: number, count = 1) =>
  new THREE.WebGLRenderTarget(width, height, {
    type: THREE.FloatType,
    depthBuffer: false,
    count,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
function reductionPyramid(size: number) {
  const levels: THREE.WebGLRenderTarget[] = [];
  while (size > 1) {
    size /= 2;
    levels.push(makeTarget(size, size));
  }
  return levels;
}

/** CPU schedules cached field passes; geometry, visibility, all 12 radiance bands and reductions stay on GPU. */
export function createPlanetaryBody(radiator: ObservedRadiator): AnalyticBody {
  if (!radiator.planet) throw new RangeError('A planetary body requires physical world state.');
  let asset = radiator.planet.asset,
    loadedFields: RasterField[] = [],
    pendingAsset: PlanetAsset | undefined,
    closed = false,
    fieldsLoaded = false;
  const abort = new AbortController(),
    placeholder = numericTexture(new Float32Array([0, 0, 0, 1]), 1, 1),
    resources = new Set<THREE.Texture>([placeholder]);
  const atlas = makeTarget(16, 16, 4),
    transmission = makeTarget(64, 48),
    scattering = [makeTarget(8, 288), makeTarget(8, 288)],
    shine = makeTarget(32, 32);
  let pyramid = [0, 1, 2].map(() => reductionPyramid(16));
  const shinePyramid = [0, 1, 2].map(() => reductionPyramid(32));
  let hierarchy: ReturnType<typeof createHeightHierarchy> | undefined;
  const uniforms = createPlanetUniforms(
    asset,
    placeholder,
    transmission.texture,
    scattering[0]!.texture,
  );
  const {
    primaryMaterial,
    transmissionMaterial,
    scatteringMaterial,
    reductionMaterial,
    shineMaterial,
    passScene,
    passGeometry,
    quad,
    passCamera,
  } = createPlanetPasses(uniforms, placeholder);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      radiance0: { value: atlas.textures[0] },
      radiance1: { value: atlas.textures[1] },
      radiance2: { value: atlas.textures[2] },
      apertureCoverage: { value: atlas.textures[3] },
      skyRadiance: { value: placeholder },
      viewportSize: { value: new THREE.Vector2() },
      bodyTransportDirection: { value: new THREE.Vector3() },
      bodyRight: { value: new THREE.Vector3() },
      bodyUp: { value: new THREE.Vector3() },
      bodyAngularRadius: { value: 1 },
      verticalScale: { value: 1 },
      resolved: { value: 0 },
      appearanceMap: { value: placeholder },
      appearanceMix: { value: 0 },
      appearanceMean: { value: 1 },
      appearanceRadii: { value: new THREE.Vector3(1, 1, 1) },
      appearanceToward: { value: new THREE.Vector3() },
      appearanceRight: { value: new THREE.Vector3() },
      appearanceUp: { value: new THREE.Vector3() },
      appearanceExtent: { value: 1 },
      appearanceDistance: { value: 1 },
    },
    vertexShader: bodyVertex,
    fragmentShader: transportShader + composeShader,
  });
  const disk = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material),
    pointGeometry = new THREE.BufferGeometry();
  pointGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  pointGeometry.setAttribute('flux', new THREE.Float32BufferAttribute([1], 1));
  pointGeometry.setAttribute(
    'magnitude',
    new THREE.Float32BufferAttribute([radiator.geometry.magnitude], 1),
  );
  pointGeometry.setAttribute('sourceColor', new THREE.Float32BufferAttribute([1, 1, 1], 3));
  for (let group = 0; group < 3; group++)
    pointGeometry.setAttribute(
      `spectrum${group}`,
      new THREE.Float32BufferAttribute([1, 1, 1, 1], 4),
    );
  const pointMaterial = createPointMaterial();
  pointMaterial.uniforms['gpuFluxEnabled']!.value = 1;
  pointMaterial.uniforms['refraction']!.value = 0;
  pointMaterial.uniforms['scintillation']!.value = 0;
  const point = new THREE.Points(pointGeometry, pointMaterial),
    group = new THREE.Group();
  point.frustumCulled = false;
  group.add(disk, point);
  disk.renderOrder = point.renderOrder = -30;
  let shouldRender = true;
  let detailLevel: 0 | 1 | 2 | 3 = 0,
    textureLevel = 0,
    appearance: THREE.Texture | undefined,
    appearanceBitmap: ImageBitmap | undefined,
    appearanceRequest: AbortController | undefined,
    fieldRequest: AbortController | undefined,
    appearanceStarted = 0,
    lastDetailTime = 0,
    retryAppearanceAt = 0,
    retryFieldsAt = 0;
  let appearanceRequestedLevel = 0;
  const releaseAppearance = () => {
    appearance?.dispose();
    appearanceBitmap?.close();
    appearance = undefined;
    appearanceBitmap = undefined;
    textureLevel = 0;
    material.uniforms['appearanceMap']!.value = placeholder;
    material.uniforms['appearanceMix']!.value = 0;
  };
  function requestDetails(now: number) {
    if (appearanceRequestedLevel > detailLevel) {
      appearanceRequest?.abort();
      appearanceRequest = undefined;
    }
    if (detailLevel < 3) {
      fieldRequest?.abort();
      fieldRequest = undefined;
    }
    if (detailLevel === 0) {
      appearanceRequest?.abort();
      appearanceRequest = undefined;
      fieldRequest?.abort();
      fieldRequest = undefined;
      if (appearance && now - lastDetailTime > 20000) releaseAppearance();
      return;
    }
    lastDetailTime = now;
    if (textureLevel < detailLevel && !appearanceRequest && now >= retryAppearanceAt) {
      const request = new AbortController();
      appearanceRequest = request;
      appearanceRequestedLevel = textureLevel + 1;
      void loadPlanetAppearance(radiator.geometry.name, textureLevel + 1, request.signal)
        .then((value) => {
          if (!value || closed || request.signal.aborted) {
            value?.bitmap.close();
            return;
          }
          const wasLoaded = textureLevel > 0;
          const next = new THREE.Texture(value.bitmap);
          next.colorSpace = THREE.SRGBColorSpace;
          next.flipY = false;
          next.wrapS = THREE.RepeatWrapping;
          next.needsUpdate = true;
          releaseAppearance();
          appearance = next;
          appearanceBitmap = value.bitmap;
          textureLevel = value.level;
          material.uniforms['appearanceMap']!.value = next;
          material.uniforms['appearanceMean']!.value = Math.max(1e-4, value.meanLuminance);
          appearanceStarted = wasLoaded ? -Infinity : performance.now();
        })
        .catch(() => {
          if (!request.signal.aborted) retryAppearanceAt = performance.now() + 30000;
        })
        .finally(() => {
          if (appearanceRequest === request) appearanceRequest = undefined;
        });
    }
    if (detailLevel === 3 && !fieldsLoaded && !fieldRequest && now >= retryFieldsAt) {
      const request = new AbortController();
      fieldRequest = request;
      void loadPlanetFields(radiator.geometry.name, request.signal)
        .then((fields) => {
          if (closed || request.signal.aborted) return;
          fieldsLoaded = true;
          if (fields.length) {
            loadedFields = fields;
            pendingAsset = fields.reduce(attachField, lastWorldAsset);
          }
        })
        .catch(() => {
          if (!request.signal.aborted) retryFieldsAt = performance.now() + 30000;
        })
        .finally(() => {
          if (fieldRequest === request) fieldRequest = undefined;
        });
    }
  }
  let radiusMeters = 1,
    extentMeters = 1,
    resolution = 16,
    fieldDirty = true,
    radianceDirty = true,
    previousKey = '',
    lastWorldAsset = asset,
    cloudEpochs: readonly number[] = [],
    stateFields: RasterField[] = [],
    lastCloudPair = '';
  let previousRadiator: ObservedRadiator | undefined;
  let configuration = 0,
    previousConfiguration = -1;
  let previousFov = NaN,
    previousAspect = NaN,
    previousHeight = NaN;
  let previousAtmosphere = false,
    previousVisible = false;
  let previousProjection = 'perspective';
  const previousView = new THREE.Matrix4();
  const direction = new THREE.Vector3();
  const screenPosition = new THREE.Vector3();
  const stats = { integrations: 0, textureProjections: 0 };
  const putSpectrum = (name: string, values: readonly number[]) => {
    const packed = uniforms[name]!.value as THREE.Vector4[];
    for (let g = 0; g < 3; g++)
      packed[g]!.set(...(values.slice(g * 4, g * 4 + 4) as [number, number, number, number]));
  };
  const texture = (field: RasterField) => {
    const result = uploadField(
      field,
      radiusMeters,
      asset.kind === 'surface' ? asset.reflectance.bands.values : undefined,
    );
    resources.add(result);
    return result;
  };
  function configure(next: PlanetAsset) {
    validatePlanet(next);
    const layers = next.atmosphere?.layers ?? [];
    if (layers.length > 4)
      throw new RangeError('The WebGL field compiler supports up to four atmospheric layers.');
    if (layers.filter((layer) => layer.state).length > 1)
      throw new RangeError('The WebGL compiler supports one dynamic cloud layer per planet.');
    if (
      layers.some((layer) => Math.abs(Math.fround(layer.asymmetry)) >= 1) ||
      (next.rings && Math.abs(Math.fround(next.rings.asymmetry)) >= 1)
    )
      throw new RangeError('Phase asymmetry must remain strictly inside (-1, 1) in float32.');
    if ((next.rings?.profile.length ?? 0) > 65536)
      throw new RangeError('The WebGL compiler supports up to 65536 ring profile samples.');
    configuration++;
    hierarchy?.dispose();
    hierarchy = undefined;
    for (const t of resources)
      if (t !== placeholder) {
        t.dispose();
        resources.delete(t);
      }
    asset = next;
    radiusMeters = asset.shape.referenceEllipsoid.radiiMeters[0];
    const radii = asset.shape.referenceEllipsoid.radiiMeters;
    uniforms['referenceRadii']!.value.set(...radii.map((v) => v / radiusMeters));
    extentMeters = planetExtentMeters(asset);
    uniforms['apertureExtent']!.value = extentMeters / radiusMeters;
    uniforms['solidSurface']!.value = asset.kind === 'surface' ? 1 : 0;
    uniforms['hasHeight']!.value = 0;
    uniforms['hasPhysicalField']!.value = 0;
    uniforms['hasOceanMask']!.value = 0;
    uniforms['hasRings']!.value = 0;
    uniforms['hasCloudState']!.value = 0;
    if (asset.shape.height) {
      const h = asset.shape.height,
        input = texture(h);
      uniforms['heightField']!.value = input;
      uniforms['heightSize']!.value.set(h.width, h.height);
      uniforms['heightDatum']!.value = h.datum!.radiusMeters / radiusMeters;
      uniforms['heightMapping']!.value.copy(fieldMapping(h));
      uniforms['hasHeight']!.value = 1;
      hierarchy = createHeightHierarchy(input, h.width, h.height);
      uniforms['heightLevelRects']!.value = hierarchy.rects;
      uniforms['heightLevelCount']!.value = hierarchy.levels;
    }
    if (asset.kind === 'surface') {
      const reflectance = asset.reflectance,
        model = reflectance.model;
      putSpectrum('reflectanceBands', reflectance.bands.values);
      uniforms['regolithReference']!.value = Math.max(
        1e-12,
        model.kind === 'hapke'
          ? (model.referenceReflectance ?? reflectance.bands.values[6]!)
          : reflectance.bands.values[6]!,
      );
      uniforms['materialKind']!.value = { lambert: 0, hapke: 1, 'ross-li': 2, ocean: 3 }[
        model.kind
      ];
      if (model.kind === 'hapke') {
        uniforms['hapkeParameters']!.value.set(
          model.singleScatteringAlbedo,
          model.asymmetry,
          model.oppositionAmplitude,
          model.oppositionWidth,
        );
        uniforms['regolithRoughness']!.value = model.roughnessRadians;
      }
      if (model.kind === 'ross-li') {
        putSpectrum('brdfIso', model.isotropic.values);
        putSpectrum('brdfVol', model.volumetric.values);
        putSpectrum('brdfGeo', model.geometric.values);
      }
      const field = model.kind === 'ross-li' ? model.parameters : reflectance.field;
      if (field) {
        uniforms['physicalField']!.value = texture(field);
        uniforms['physicalGroups']!.value = model.kind === 'ross-li' ? 9 : 3;
        uniforms['physicalSize']!.value.set(field.width, field.height);
        uniforms['physicalMapping']!.value.copy(fieldMapping(field));
        uniforms['hasPhysicalField']!.value = 1;
      }
      const ocean = model.kind === 'ocean' ? model : reflectance.ocean;
      if (ocean) {
        uniforms['oceanParameters']!.value.set(
          ocean.refractiveIndex,
          ocean.windSpeedMetersPerSecond,
          ocean.diffuse.values[6]!,
        );
        putSpectrum('oceanDiffuse', ocean.diffuse.values);
      }
      if (reflectance.oceanMask) {
        uniforms['oceanMask']!.value = texture(reflectance.oceanMask);
        uniforms['oceanMapping']!.value.copy(fieldMapping(reflectance.oceanMask));
        uniforms['hasOceanMask']!.value = 1;
      }
    }
    uniforms['layerCount']!.value = layers.length;
    uniforms['atmosphereTop']!.value =
      Math.max(0, ...layers.map((v) => v.topAltitudeMeters)) / radiusMeters;
    uniforms['multipleEnabled']!.value = (asset.atmosphere?.scatteringOrders ?? 0) > 0 ? 1 : 0;
    layers.forEach((layer, i) => {
      uniforms['layerGeometry']!.value[i].set(
        layer.baseAltitudeMeters / radiusMeters,
        layer.topAltitudeMeters / radiusMeters,
        layer.scaleHeightMeters / radiusMeters,
        layer.asymmetry,
      );
      uniforms['layerPhase']!.value[i] = layer.phase === 'rayleigh' ? 0 : 1;
      packSpectrum(layer.opticalDepth.values).forEach((v, g) =>
        uniforms['layerDepth']!.value[i * 3 + g].copy(v),
      );
      packSpectrum(layer.singleScatteringAlbedo.values).forEach((v, g) =>
        uniforms['layerAlbedo']!.value[i * 3 + g].copy(v),
      );
    });
    const dynamic = layers.map((v, i) => ({ state: v.state, index: i })).filter((v) => v.state);
    const state = dynamic[0]?.state ?? asset.clouds;
    cloudEpochs = state?.epochs.map((v) => v.epoch.julianDay) ?? [];
    stateFields = state?.epochs.map((v) => v.opticalDepth) ?? [];
    uniforms['cloudLayer']!.value = dynamic[0]?.index ?? Math.max(0, layers.length - 1);
    lastCloudPair = '';
    if (asset.rings) {
      const ring = asset.rings,
        count = Math.max(2, ring.profile.length),
        values = new Float32Array(count * 4);
      ring.profile.forEach((v, i) => {
        values[i * 4] = v.radiusMeters / radiusMeters;
        values[i * 4 + 1] = v.normalOpticalDepth;
      });
      const profile = numericTexture(values, count, 1);
      profile.minFilter = profile.magFilter = THREE.NearestFilter;
      resources.add(profile);
      uniforms['ringProfile']!.value = profile;
      uniforms['ringProfileCount']!.value = count;
      uniforms['ringDimensions']!.value.set(
        ring.innerRadiusMeters / radiusMeters,
        ring.outerRadiusMeters / radiusMeters,
        ring.halfThicknessMeters / radiusMeters,
      );
      uniforms['hasRings']!.value = 1;
      putSpectrum('ringAlbedo', ring.singleScatteringAlbedo.values);
      uniforms['ringAsymmetry']!.value = ring.asymmetry;
    }
    specializePlanetMaterial(primaryMaterial, asset, !!asset.shape.height && resolution >= 128);
    stats.textureProjections++;
    fieldDirty = radianceDirty = true;
  }
  function reduce(
    renderer: THREE.WebGLRenderer,
    input: THREE.Texture,
    levels: readonly THREE.WebGLRenderTarget[],
    size: number,
    timer?: GpuTimer,
  ) {
    const query = timer?.begin('planetary-reductions') ?? null;
    quad.material = reductionMaterial;
    for (const target of levels) {
      reductionMaterial.uniforms['inputField']!.value = input;
      reductionMaterial.uniforms['inputSize']!.value.set(size, size);
      renderer.setRenderTarget(target);
      renderer.render(passScene, passCamera);
      input = target.texture;
      size /= 2;
    }
    timer?.end(query);
    return input;
  }
  function render(renderer: THREE.WebGLRenderer, timer?: GpuTimer) {
    if (closed || !shouldRender) return;
    if (detailLevel === 0 && !radiator.illuminatesObserver) return;
    if (pendingAsset) {
      configure(pendingAsset);
      pendingAsset = undefined;
    }
    if (!radianceDirty && !fieldDirty) return;
    if (fieldDirty) {
      for (const texture of resources) {
        const image = texture.image as { width?: number; height?: number } | undefined;
        if (
          (image?.width ?? 0) > renderer.capabilities.maxTextureSize ||
          (image?.height ?? 0) > renderer.capabilities.maxTextureSize
        )
          throw new RangeError('Planetary field exceeds the GPU texture-size limit.');
      }
    }
    withRendererState(renderer, () => {
      const fieldQuery = timer?.begin('planetary-fields') ?? null;
      if (hierarchy) {
        hierarchy.render(renderer);
        uniforms['heightHierarchy']!.value = hierarchy.texture;
      }
      if (fieldDirty && asset.atmosphere) {
        quad.material = transmissionMaterial;
        renderer.setRenderTarget(transmission);
        renderer.render(passScene, passCamera);
        let history = scattering[0]!,
          output = scattering[1]!;
        renderer.setRenderTarget(history);
        renderer.clear();
        quad.material = scatteringMaterial;
        for (let order = 0; order <= asset.atmosphere.scatteringOrders; order++) {
          uniforms['scatteringOrder']!.value = order;
          uniforms['planetaryScattering']!.value = history.texture;
          renderer.setRenderTarget(output);
          renderer.render(passScene, passCamera);
          [history, output] = [output, history];
        }
        uniforms['planetaryScattering']!.value = history.texture;
      }
      timer?.end(fieldQuery);
      if (uniforms['secondaryFluxScale']!.value > 0)
        for (let g = 0; g < 3; g++) {
          const query = timer?.begin('planetary-photometry') ?? null;
          shineMaterial.uniforms['spectralGroup']!.value = g;
          quad.material = shineMaterial;
          renderer.setRenderTarget(shine);
          renderer.render(passScene, passCamera);
          timer?.end(query);
          uniforms[`secondaryFlux${g}`]!.value = reduce(
            renderer,
            shine.texture,
            shinePyramid[g]!,
            32,
            timer,
          );
        }
      quad.material = primaryMaterial;
      const query = timer?.begin('planetary-photometry') ?? null;
      renderer.setRenderTarget(atlas);
      renderer.render(passScene, passCamera);
      timer?.end(query);
      for (let g = 0; g < 3; g++)
        pointMaterial.uniforms[`gpuFlux${g}`]!.value = reduce(
          renderer,
          atlas.textures[g]!,
          pyramid[g]!,
          resolution,
          timer,
        );
    });
    fieldDirty = radianceDirty = false;
    stats.integrations++;
  }
  function update(
    r: ObservedRadiator,
    camera: THREE.PerspectiveCamera,
    height: number,
    atmosphere: boolean,
  ) {
    const world = r.planet;
    if (!world || closed) return;
    if (pendingAsset) {
      configure(pendingAsset);
      pendingAsset = undefined;
      previousKey = '';
    }
    if (world.asset !== lastWorldAsset) {
      lastWorldAsset = world.asset;
      configure(
        loadedFields
          .filter((field) => !(field.semantic === 'height' && world.asset.shape.height))
          .reduce(attachField, world.asset),
      );
      previousKey = '';
    }
    const radiusPixels =
        r.geometry.angularRadius * pixelsPerRadian(camera, height, direction.copy(r.direction)),
      resolved = THREE.MathUtils.smoothstep(radiusPixels, 0.3, 1.5);
    group.position.copy(r.direction).multiplyScalar(1000);
    const projected = projectDirection(camera, group.position, screenPosition);
    const margin = Math.max(
      0.02,
      (((4 * extentMeters) / length(world.observer)) *
        pixelsPerRadian(camera, height, group.position)) /
        height,
    );
    shouldRender =
      projected !== null &&
      Math.abs(projected.x) < 1 + margin / camera.aspect &&
      Math.abs(projected.y) < 1 + margin;
    const now = performance.now();
    detailLevel = planetDetailLevel(radiusPixels, shouldRender && group.visible);
    requestDetails(now);
    material.uniforms['appearanceMix']!.value = appearance
      ? Math.min(1, (now - appearanceStarted) / 350)
      : 0;
    // Keep resource retries, release deadlines and appearance fades live even on a paused view.
    // Geometry, spectral uniforms and photometry keys depend only on these render inputs.
    const projection = projectionKind(camera);
    if (
      previousRadiator === r &&
      previousConfiguration === configuration &&
      previousFov === camera.fov &&
      previousAspect === camera.aspect &&
      previousHeight === height &&
      previousAtmosphere === atmosphere &&
      previousVisible === group.visible &&
      previousProjection === projection &&
      previousView.equals(camera.matrixWorldInverse)
    ) {
      shouldRender ||= r.illuminatesObserver === true;
      return;
    }
    previousRadiator = r;
    previousConfiguration = configuration;
    previousFov = camera.fov;
    previousAspect = camera.aspect;
    previousHeight = height;
    previousAtmosphere = atmosphere;
    previousVisible = group.visible;
    previousProjection = projection;
    previousView.copy(camera.matrixWorldInverse);
    const nextResolution =
      radiusPixels < 1 || !shouldRender || (detailLevel === 0 && !r.illuminatesObserver)
        ? 16
        : Math.min(
            512,
            Math.max(
              32,
              2 ** Math.ceil(Math.log2((radiusPixels * 2 * extentMeters) / radiusMeters)),
            ),
          );
    if (nextResolution !== resolution) {
      pyramid.flat().forEach((t) => t.dispose());
      pyramid = [0, 1, 2].map(() => reductionPyramid(nextResolution));
      atlas.setSize(nextResolution, nextResolution);
      resolution = nextResolution;
      specializePlanetMaterial(primaryMaterial, asset, !!asset.shape.height && resolution >= 128);
      radianceDirty = true;
    }
    shouldRender ||= r.illuminatesObserver === true;
    const toward = normalize(world.observer),
      right = normalize(
        cross(Math.abs(toward.z) < 0.99 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 }, toward),
      ),
      up = cross(toward, right),
      localRight = transform(world.bodyToLocal, right),
      localUp = transform(world.bodyToLocal, up);
    uniforms['viewToward']!.value.copy(toward);
    uniforms['viewRight']!.value.copy(right);
    uniforms['viewUp']!.value.copy(up);
    uniforms['observerDistance']!.value = length(world.observer) / radiusMeters;
    material.uniforms['appearanceRadii']!.value.copy(uniforms['referenceRadii']!.value).addScalar(
      uniforms['atmosphereTop']!.value,
    );
    material.uniforms['appearanceToward']!.value.copy(toward);
    material.uniforms['appearanceRight']!.value.copy(right);
    material.uniforms['appearanceUp']!.value.copy(up);
    material.uniforms['appearanceExtent']!.value = extentMeters / radiusMeters;
    material.uniforms['appearanceDistance']!.value = length(world.observer) / radiusMeters;
    const observed = new THREE.Vector3(r.direction.x, r.direction.y, r.direction.z),
      projectedRight = new THREE.Vector3(localRight.x, localRight.y, localRight.z);
    projectedRight.addScaledVector(observed, -projectedRight.dot(observed)).normalize();
    const projectedUp = new THREE.Vector3()
      .crossVectors(observed.clone().negate(), projectedRight)
      .normalize();
    if (projectedUp.dot(new THREE.Vector3(localUp.x, localUp.y, localUp.z)) < 0) {
      projectedUp.negate();
      projectedRight.negate();
    }
    disk.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(projectedRight, projectedUp, observed.clone().negate()),
    );
    const angularExtent = Math.atan(extentMeters / length(world.observer)),
      physicalAltitude =
        (Math.atan2(r.physicalCenter.y, Math.hypot(r.physicalCenter.x, r.physicalCenter.z)) * 180) /
        Math.PI,
      radiusDegrees = (r.geometry.angularRadius * 180) / Math.PI;
    const vertical =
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
    disk.scale.set(Math.tan(angularExtent) * 1000, Math.tan(angularExtent) * 1000 * vertical, 1);
    material.uniforms['bodyDirection']!.value.copy(r.direction).normalize();
    material.uniforms['bodyTransportDirection']!.value.copy(r.physicalCenter).normalize();
    material.uniforms['bodyRight']!.value.copy(projectedRight);
    material.uniforms['bodyUp']!.value.copy(projectedUp);
    material.uniforms['bodyAngularRadius']!.value = angularExtent;
    material.uniforms['verticalScale']!.value = vertical;
    material.uniforms['resolved']!.value = resolved;
    const sun = scale(world.solarCenter, 1 / radiusMeters);
    uniforms['solarCenter']!.value.copy(sun);
    uniforms['solarRadius']!.value = 695700000 / radiusMeters;
    putSpectrum('solarBands', solarSpectrum(length(world.solarCenter) / 149597870700).values);
    const localToBody = transpose(world.bodyToLocal),
      blockers = uniforms['blockers']!.value as THREE.Vector4[],
      observerBlockers = uniforms['observerBlockers']!.value as THREE.Vector4[];
    if (r.occluders.length > CAPACITY)
      throw new RangeError(`The WebGL compiler supports up to ${CAPACITY} occulting bodies.`);
    let count = 0;
    for (const blocker of r.occluders) {
      if (count >= CAPACITY) break;
      const center = transform(
        localToBody,
        scale(sub(blocker.center, r.physicalCenter), 149597870700 / radiusMeters),
      );
      const observerCenter = transform(
        localToBody,
        scale(blocker.center, 149597870700 / radiusMeters),
      );
      observerBlockers[count]!.set(
        observerCenter.x,
        observerCenter.y,
        observerCenter.z,
        (blocker.radius * 149597870700) / radiusMeters,
      );
      blockers[count++]!.set(
        center.x,
        center.y,
        center.z,
        (blocker.radius * 149597870700) / radiusMeters,
      );
    }
    uniforms['blockerCount']!.value = count;
    uniforms['secondaryFluxScale']!.value = 0;
    if (asset.id === 'Moon' && count > 0) {
      const earth = blockers[0]!;
      shineMaterial.uniforms['reflectorCenter']!.value.set(earth.x, earth.y, earth.z);
      shineMaterial.uniforms['reflectorRadius']!.value = earth.w;
      uniforms['secondaryDirection']!.value.set(earth.x, earth.y, earth.z).normalize();
      uniforms['secondaryRadius']!.value = Math.asin(
        earth.w / Math.hypot(earth.x, earth.y, earth.z),
      );
      uniforms['secondaryFluxScale']!.value =
        (4 * earth.w ** 2) / (earth.x ** 2 + earth.y ** 2 + earth.z ** 2);
    }
    if (cloudEpochs.length) {
      const day = world.epoch.julianDay,
        upper = cloudEpochs.findIndex((v) => v >= day),
        b = upper < 0 ? cloudEpochs.length - 1 : upper,
        a = Math.max(0, b - 1),
        state = asset.atmosphere?.layers.find((v) => v.state)?.state ?? asset.clouds,
        t =
          a === b
            ? 0
            : THREE.MathUtils.clamp(
                (day - cloudEpochs[a]!) / (cloudEpochs[b]! - cloudEpochs[a]!),
                0,
                1,
              ),
        near = state?.interpolation === 'nearest';
      const first = near ? (t <= 0.5 ? a : b) : a,
        second = near ? first : b,
        pair = `${first}:${second}`;
      if (pair !== lastCloudPair) {
        uniforms['cloudState0']!.value = texture(stateFields[first]!);
        uniforms['cloudState1']!.value = texture(stateFields[second]!);
        uniforms['cloudMapping0']!.value.copy(fieldMapping(stateFields[first]!));
        uniforms['cloudMapping1']!.value.copy(fieldMapping(stateFields[second]!));
        lastCloudPair = pair;
        radianceDirty = true;
      }
      uniforms['cloudFraction']!.value = near ? 0 : t;
      uniforms['cloudAdvection']!.value.set(
        ((day - cloudEpochs[first]!) * 86400 * (state?.angularVelocityRadiansPerSecond ?? 0)) /
          (2 * Math.PI),
        ((day - cloudEpochs[second]!) * 86400 * (state?.angularVelocityRadiansPerSecond ?? 0)) /
          (2 * Math.PI),
      );
      uniforms['hasCloudState']!.value = 1;
    }
    const key = [
      length(world.observer) / extentMeters < 100
        ? Math.round(Math.log(length(world.observer)) * 1e5)
        : 0,
      ...[toward.x, toward.y, toward.z].map((v) => Math.round(v * 1e5)),
      ...[sun.x, sun.y, sun.z].map((v) => Math.round((v / Math.max(1, length(sun))) * 1e5)),
      Math.round(Math.log(length(sun)) * 1e4),
      ...blockers
        .slice(0, count)
        .flatMap((v) => [v.x, v.y, v.z, v.w].map((n) => Math.round(n * 1e4))),
      cloudEpochs.length ? Math.floor(world.epoch.julianDay * 1440) : 0,
    ].join(':');
    if (key !== previousKey) {
      previousKey = key;
      radianceDirty = true;
    }
    pointMaterial.uniforms['gpuFluxScale']!.value =
      ((2 * extentMeters) / length(world.observer)) ** 2;
    pointMaterial.uniforms['pointWeight']!.value = 1 - resolved;
    const physicalPoint = detailLevel > 0 || r.illuminatesObserver;
    pointMaterial.uniforms['gpuFluxEnabled']!.value = physicalPoint ? 1 : 0;
    if (!physicalPoint) {
      pointGeometry.getAttribute('flux').setX(0, r.irradiance * r.visibility);
      pointGeometry.getAttribute('flux').needsUpdate = true;
      pointGeometry.getAttribute('magnitude').setX(0, r.geometry.magnitude);
      pointGeometry.getAttribute('magnitude').needsUpdate = true;
      for (let g = 0; g < 3; g++) {
        pointMaterial.uniforms[`gpuFlux${g}`]!.value = placeholder;
        const bands = pointGeometry.getAttribute(`spectrum${g}`);
        bands.setXYZW(
          0,
          ...(r.spectralIrradiance.values
            .slice(g * 4, g * 4 + 4)
            .map((value) => value / Math.max(1e-30, r.irradiance)) as [
            number,
            number,
            number,
            number,
          ]),
        );
        bands.needsUpdate = true;
      }
      pointMaterial.uniforms['pointWeight']!.value = 1;
    }
    disk.visible = !!physicalPoint && resolved > 0.001;
    point.visible = !physicalPoint || resolved < 0.999;
  }
  function loadAlbedo() {
    // View-driven update() requests resources; boot must not initiate downloads.
  }
  function compile(renderer: THREE.WebGLRenderer) {
    if (closed || !shouldRender || (detailLevel === 0 && !radiator.illuminatesObserver))
      return Promise.resolve();
    const previous = quad.material;
    const passes: [THREE.ShaderMaterial, THREE.WebGLRenderTarget][] = [
      [primaryMaterial, atlas],
      [reductionMaterial, pyramid[0]![0]!],
    ];
    if (uniforms['secondaryFluxScale']!.value > 0) passes.push([shineMaterial, shine]);
    if (asset.atmosphere)
      passes.push([transmissionMaterial, transmission], [scatteringMaterial, scattering[0]!]);
    try {
      return Promise.all(
        passes.map(([material, target]) => {
          quad.material = material;
          return compilePass(renderer, passScene, passCamera, target);
        }),
      );
    } finally {
      quad.material = previous;
    }
  }
  configure(asset);
  function inspect(renderer: THREE.WebGLRenderer) {
    const spectralIrradiance: number[] = [],
      centerRadiance: number[] = [],
      pixels = new Float32Array(4);
    for (let g = 0; g < 3; g++) {
      renderer.readRenderTargetPixels(pyramid[g]![pyramid[g]!.length - 1]!, 0, 0, 1, 1, pixels);
      spectralIrradiance.push(
        ...Array.from(pixels, (v) => v * pointMaterial.uniforms['gpuFluxScale']!.value),
      );
      renderer.readRenderTargetPixels(
        atlas,
        Math.floor(resolution / 2),
        Math.floor(resolution / 2),
        1,
        1,
        pixels,
        0,
        g,
      );
      centerRadiance.push(...pixels);
    }
    return { resolution, spectralIrradiance, centerRadiance };
  }
  material.addEventListener('dispose', () => {
    if (closed) return;
    closed = true;
    abort.abort();
    appearanceRequest?.abort();
    fieldRequest?.abort();
    releaseAppearance();
    hierarchy?.dispose();
    resources.forEach((t) => t.dispose());
    [atlas, transmission, ...scattering, shine, ...pyramid.flat(), ...shinePyramid.flat()].forEach(
      (t) => t.dispose(),
    );
    [
      primaryMaterial,
      transmissionMaterial,
      scatteringMaterial,
      reductionMaterial,
      shineMaterial,
    ].forEach((m) => m.dispose());
    passGeometry.dispose();
  });
  material.uniforms['bodyDirection'] = { value: new THREE.Vector3() };
  prepareProjection(group);
  return {
    group,
    disk,
    point,
    update,
    loadAlbedo,
    compile,
    render,
    inspect,
    photometryStats: stats,
    detailLevel: () => detailLevel,
    spectralFlux: () => ({
      textures: pyramid.map((levels) => levels[levels.length - 1]!.texture),
      solidAngleScale: pointMaterial.uniforms['gpuFluxScale']!.value,
      revision: stats.integrations,
    }),
  };
}
