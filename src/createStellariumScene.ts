import * as THREE from 'three';
import { Refraction } from 'astronomy-engine';
import {
  SimulationClock,
  LOCATIONS,
  localSiderealHours,
  moonPhaseName,
  validateLocation,
} from '@engine/astronomy';
import type { BodyPosition, ObserverLocation } from '@engine/astronomy';
import {
  createObservationSampler,
  createObservationEnvironment,
  createAtmosphereOpticalState,
  PLANET_RADIUS_KM,
  compileOpticalAtmosphere,
  integrateDensityColumnsInto,
  rayIntersectsGround,
  SPECTRAL_WAVELENGTHS_NM,
  SPECTRAL_RESPONSE_WEIGHTS,
  extinction550Magnitude,
  reconstructOpticalAtmosphere,
} from '@engine/observation';
import type {
  ObservationFrame,
  OpticalMode,
  ObservationEnvironment,
  ReconstructedAtmosphere,
  AtmosphericObservation,
} from '@engine/observation';
import {
  StellariumCameraController,
  createAtmosphere,
  createPointSources,
  createDefaultPsfTexture,
  createGpuOptics,
  createDisplayPass,
  createAnalyticBody,
  createLightingUniforms,
  bindLighting,
  createSkyMeter,
  disposeObjectTree,
  DEG,
  RAD,
  type AtmosphereDiagnostics,
} from '@engine/scene';
import type * as SecondaryLayers from '@engine/scene/secondaryLayers';
import { stars, starByHip, starDirection } from '@engine/scene/catalog';
import type { CatalogStar } from '@engine/scene/catalog';
import type { PlanetAsset } from '@engine/planetary';
import { compilePass } from '@engine/scene/warmup';
import { objectFov } from '@engine/scene/view';
import { CAMERA_EYE_HEIGHT } from '@engine/scene/math';
import { objectName, type Locale } from './app/i18n/locale';

const STAR_EPOCH_MS = Date.UTC(2000, 0, 1, 12);
const JULIAN_YEAR_MS = 365.25 * 86400000;

export interface SceneLayers {
  atmosphere: boolean;
  constellations: boolean;
  grid: boolean;
  landscape: boolean;
  labels: boolean;
  milkyWay: boolean;
}
export type BootStage = 'shell' | 'observation-ready' | 'render-ready' | 'sky-visible' | 'enhanced';
export interface SelectedObject {
  id: string;
  name: string;
  kind: 'star' | 'body';
  azimuth: number;
  altitude: number;
  magnitude: number;
  ra: number;
  dec: number;
  distanceAu?: number;
  illumination?: number;
}
export interface SceneSnapshot {
  date: Date;
  location: ObserverLocation;
  bodies: BodyPosition[];
  selected: SelectedObject | null;
  azimuth: number;
  altitude: number;
  fov: number;
  timeScale: number;
  siderealHours: number;
  moonPhase: string;
  eclipseVisibility: number;
}
export interface StellariumSceneApi {
  lightingDiagnostics(): AtmosphereDiagnostics & {
    skyRenders: number;
    frames: number;
    integrations: number;
    textureProjections: number;
    extinction550Magnitude: number;
    atmosphericObservation: AtmosphericObservation | null;
    reconstructionAssumptions: readonly string[];
  };
  setDate(date: Date): void;
  setTimeScale(rate: number): void;
  setLocation(location: ObserverLocation): void;
  setEnvironment(environment: ObservationEnvironment): void;
  setPlanetaryAsset(asset: PlanetAsset): void;
  setAtmosphericObservation(observation: AtmosphericObservation): ReconstructedAtmosphere;
  setLayers(layers: Partial<SceneLayers>): void;
  setOptics(mode: OpticalMode): void;
  setExposure(ev: number): void;
  setLimitingMagnitude(magnitude: number): void;
  selectObject(id: string | null): void;
  focusObject(id: string): void;
  zoomObject(id: string): void;
  setFov(degrees: number): void;
  setView(azimuth: number, altitude: number, fov: number): void;
  setLocale(locale: Locale): void;
  dispose(): void;
}
export interface SceneOptions {
  locale?: Locale;
  initialDate?: Date;
  location?: ObserverLocation;
  environment?: ObservationEnvironment;
  onSnapshot?(snapshot: SceneSnapshot): void;
  onSelect?(id: string): void;
  onError?(message: string): void;
  onFirstFrame?(): void;
}

export function createStellariumScene(
  canvas: HTMLCanvasElement,
  options: SceneOptions = {},
): StellariumSceneApi {
  function bootStage(stage: BootStage) {
    canvas.dataset['bootStage'] = stage;
    performance.mark(`stellune:${stage}`);
  }
  const clock = new SimulationClock(options.initialDate ?? new Date());
  let locale = options.locale ?? 'en';
  let location = validateLocation(options.location ?? LOCATIONS[0]!);
  let layers: SceneLayers = {
    atmosphere: true,
    constellations: true,
    grid: false,
    landscape: true,
    labels: true,
    milkyWay: true,
  };
  let opticalMode: OpticalMode = 'eye';
  let exposureBias = 0;
  let limitingMagnitude = 6.5;
  let selectedId: string | null = null;
  let selectedStar: CatalogStar | undefined;
  let tracking = false;
  let trackingCentered = false;
  let disposed = false;
  let stale = true;
  const sampleObservation = createObservationSampler();
  const planetaryAbort = new AbortController();
  let precisionRequest: AbortController | undefined,
    precisionReady = false,
    precisionRetryAt = 0;
  function updatePrecision(demand: boolean) {
    if (!demand) {
      precisionRequest?.abort();
      precisionRequest = undefined;
      return;
    }
    if (precisionReady || precisionRequest || performance.now() < precisionRetryAt) return;
    const request = new AbortController();
    precisionRequest = request;
    void import('@engine/planetary/spice')
      .then((module) => module.loadSpiceEphemeris('/planetary/kernels', request.signal))
      .then((provider) => {
        if (disposed || request.signal.aborted) return;
        precisionReady = true;
        sampleObservation.setSpice(provider);
        stale = true;
      })
      .catch(() => {
        if (!request.signal.aborted) precisionRetryAt = performance.now() + 30000;
      })
      .finally(() => {
        if (precisionRequest === request) precisionRequest = undefined;
      });
  }
  let frameData: ObservationFrame = sampleObservation(clock.date, location, layers.atmosphere);
  bootStage('observation-ready');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  performance.mark('stellune:webgl-ready');
  const gl = renderer.getContext();
  const pointRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
  const maxPointSize = pointRange[1] ?? 32;
  // Radiance remains float HDR until the single perception/display pass.
  if (!renderer.extensions.has('EXT_color_buffer_float')) {
    renderer.dispose();
    throw new Error('The HDR observation model requires WebGL 2 with floating-point support.');
  }
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.FloatType,
    depthBuffer: true,
  });
  // Keep foreground atmospheric radiance available when an opaque body hides stars.
  const skyTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.FloatType,
    depthBuffer: false,
  });
  const scene = new THREE.Scene();
  const atmosphereScene = new THREE.Scene();
  scene.background = skyTarget.texture;
  const overlay = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(64, 1, 0.03, 12000);
  const controller = new StellariumCameraController(canvas, camera, {
    azimuth: 180 * DEG,
    altitude: 32 * DEG,
    fov: 64,
  });
  controller.onManualMove = () => {
    tracking = false;
  };
  const atmosphere = createAtmosphere();
  let environment = createObservationEnvironment({
    ...options.environment,
    atmosphere: createAtmosphereOpticalState({
      ...options.environment?.atmosphere,
      observerAltitudeKm: Math.max(0, Math.min(100, location.elevation / 1000)),
    }),
  });
  atmosphere.setEnvironment(environment);
  const lighting = createLightingUniforms(location.elevation, atmosphere.transmission);
  lighting.transportCloudDepth.value = environment.clouds.opticalDepth;
  let compiledAtmosphere = compileOpticalAtmosphere(environment.atmosphere);
  const transmissionCoefficients = SPECTRAL_WAVELENGTHS_NM.map((wavelength) =>
    compiledAtmosphere.coefficients(wavelength),
  );
  const transmissionColumns = new Float64Array(3);
  const sourceTransmissions = new Float64Array(frameData.radiators.length * 3);
  const sourceTransmissionFrames = new Uint32Array(frameData.radiators.length);
  let sourceTransmissionFrame = 0;
  let atmosphericObservation: AtmosphericObservation | null = null;
  let reconstructionAssumptions: readonly string[] = [];
  function rebuildTransmissionCoefficients() {
    for (let i = 0; i < SPECTRAL_WAVELENGTHS_NM.length; i++)
      transmissionCoefficients[i] = compiledAtmosphere.coefficients(SPECTRAL_WAVELENGTHS_NM[i]!);
  }
  function sourceTransmission(radiator: ObservationFrame['radiators'][number], index: number) {
    const offset = index * 3;
    if (sourceTransmissionFrames[index] === sourceTransmissionFrame) return offset;
    const center = radiator.physicalCenter;
    const mu = center.y / Math.hypot(center.x, center.y, center.z);
    const radiusKm = PLANET_RADIUS_KM + environment.atmosphere.observerAltitudeKm;
    if (rayIntersectsGround(radiusKm, mu)) {
      sourceTransmissions[offset] = 0;
      sourceTransmissions[offset + 1] = 0;
      sourceTransmissions[offset + 2] = 0;
      sourceTransmissionFrames[index] = sourceTransmissionFrame;
      return offset;
    }
    integrateDensityColumnsInto(compiledAtmosphere, radiusKm, mu, 256, transmissionColumns);
    let beforeX = 0,
      beforeY = 0,
      beforeZ = 0,
      afterX = 0,
      afterY = 0,
      afterZ = 0;
    const spectrum = radiator.spectralIrradiance.values;
    for (let i = 0; i < SPECTRAL_WAVELENGTHS_NM.length; i++) {
      const value = spectrum[i]!;
      const weights = SPECTRAL_RESPONSE_WEIGHTS[i]!;
      const coefficients = transmissionCoefficients[i]!;
      const transmittance = Math.exp(
        -(
          transmissionColumns[0]! * coefficients.rayleighKmInverse +
          transmissionColumns[1]! * coefficients.aerosolKmInverse +
          transmissionColumns[2]! * coefficients.ozoneKmInverse
        ),
      );
      beforeX += value * weights[0];
      beforeY += value * weights[1];
      beforeZ += value * weights[2];
      const transmittedValue = value * transmittance;
      afterX += transmittedValue * weights[0];
      afterY += transmittedValue * weights[1];
      afterZ += transmittedValue * weights[2];
    }
    const originalR = 3.2404542 * beforeX - 1.5371385 * beforeY - 0.4985314 * beforeZ;
    const originalG = -0.969266 * beforeX + 1.8760108 * beforeY + 0.041556 * beforeZ;
    const originalB = 0.0556434 * beforeX - 0.2040259 * beforeY + 1.0572252 * beforeZ;
    const transmittedR = 3.2404542 * afterX - 1.5371385 * afterY - 0.4985314 * afterZ;
    const transmittedG = -0.969266 * afterX + 1.8760108 * afterY + 0.041556 * afterZ;
    const transmittedB = 0.0556434 * afterX - 0.2040259 * afterY + 1.0572252 * afterZ;
    const cloud = Math.exp(-environment.clouds.opticalDepth / Math.max(0.05, Math.abs(mu)));
    sourceTransmissions[offset] = (Math.max(0, transmittedR) / Math.max(1e-30, originalR)) * cloud;
    sourceTransmissions[offset + 1] =
      (Math.max(0, transmittedG) / Math.max(1e-30, originalG)) * cloud;
    sourceTransmissions[offset + 2] =
      (Math.max(0, transmittedB) / Math.max(1e-30, originalB)) * cloud;
    sourceTransmissionFrames[index] = sourceTransmissionFrame;
    return offset;
  }
  function setSelectedId(id: string | null) {
    selectedId = id;
    selectedStar = id?.startsWith('star:') ? starByHip.get(Number(id.slice(5))) : undefined;
  }
  let lightingEpoch = NaN;
  let skyDirty = true;
  let skyRenders = 0,
    renderedFrames = 0;
  let skyFov = NaN;
  const skyRotation = new THREE.Quaternion(0, 0, 0, 0);
  const meter = createSkyMeter(atmosphere.material.uniforms);
  const catalog = createPointSources(clock.date);
  const eqGroup = new THREE.Group();
  eqGroup.matrixAutoUpdate = false;
  eqGroup.add(catalog.points);
  const lineGroup = new THREE.Group();
  lineGroup.matrixAutoUpdate = false;
  const bodyMeshes = frameData.radiators.map(createAnalyticBody);
  for (const body of bodyMeshes)
    body.disk.material.uniforms['skyRadiance']!.value = skyTarget.texture;
  const pointMaterials = [catalog.material, ...bodyMeshes.map((body) => body.point.material)];
  for (const material of pointMaterials) bindLighting(material, lighting);
  for (const material of pointMaterials)
    material.uniforms['visibilitySkyView']!.value = atmosphere.skyView;
  for (const body of bodyMeshes) bindLighting(body.disk.material, lighting);
  let secondary: typeof SecondaryLayers | null = null;
  let galaxy: ReturnType<typeof SecondaryLayers.createMilkyWay> | null = null;
  let constellation: ReturnType<typeof SecondaryLayers.createConstellationLines> | null = null;
  let grid: ReturnType<typeof SecondaryLayers.createHorizontalGrid> | null = null;
  let landscape: ReturnType<typeof SecondaryLayers.createLandscape> | null = null;
  let directionLabels: ReturnType<typeof SecondaryLayers.createDirectionLabels> | null = null;
  let bodyLabels: THREE.Object3D[] = [];
  const starLabelGroup = new THREE.Group();
  starLabelGroup.matrixAutoUpdate = false;
  let starLabels: THREE.Object3D[] = [];
  const starLabelDirections: { x: number; y: number; z: number }[] = [];
  let starLabelTangents: THREE.Vector3[] = [];
  const namedStars = stars.filter((star) => star.magnitude < 2 && !star.name.startsWith('HIP'));
  let selectionMarker: THREE.Mesh | null = null;
  scene.add(eqGroup, ...bodyMeshes.map((b) => b.group));
  atmosphereScene.add(atmosphere.mesh);
  const display = createDisplayPass();
  const outputBits =
    Math.min(
      gl.getParameter(gl.RED_BITS),
      gl.getParameter(gl.GREEN_BITS),
      gl.getParameter(gl.BLUE_BITS),
    ) || 8;
  display.material.uniforms['quantizationSteps']!.value = 2 ** outputBits - 1;
  display.material.uniforms['radiance']!.value = target.texture;
  const psf: THREE.DataTexture | null = createDefaultPsfTexture();
  for (const material of pointMaterials) {
    material.uniforms['psf']!.value = psf;
    material.uniforms['psfSize']!.value = psf.image.width;
  }
  let width = 1,
    height = 1;
  let psfFov = 0;
  let gpuOptics: ReturnType<typeof createGpuOptics> | null = null;
  let animationFrame = 0;
  let secondaryFrame = 0;
  let psfFrame = 0;
  let secondaryReady = false;
  let psfReady = false;
  let labelScaleFov = -1;
  let labelScaleHeight = -1;
  let lastNow = performance.now();
  const preparedFrame = { dt: 0, desiredExposure: 0, sourceGazeRadiance: 0 };
  let selectedAzimuth = 0;
  let selectedAltitude = 0;
  let lastSnapshot = 0,
    lastStarEpoch = clock.date.getTime();
  let pointerStart: { x: number; y: number } | null = null;
  const labelOffset = new THREE.Vector3();
  const selectedDirection = new THREE.Vector3();
  const radiatorDirection = new THREE.Vector3();
  const meteringWorld = new THREE.Vector3();
  const meteringView = new THREE.Vector3();
  const meteringProjected = new THREE.Vector3();
  const selectionPosition = new THREE.Vector3();
  let lastConstellationEpoch = clock.date.getTime();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('webglcontextlost', contextLost);
  document.addEventListener('visibilitychange', visibilityChanged);
  updateEquatorialTransform();
  resize();
  canvas.dataset['sceneReady'] = 'false';
  canvas.dataset['layersReady'] = 'false';
  canvas.dataset['psfReady'] = 'false';
  performance.mark('stellune:core-scene-ready');
  // Each compile call submits its work synchronously; the driver can finish it
  // while the UI attaches preferences and the initial observation is published.
  void Promise.all([
    atmosphere.compile(renderer),
    meter.compile(renderer),
    compilePass(renderer, atmosphereScene, camera, skyTarget),
    compilePass(renderer, scene, camera, target),
    compilePass(renderer, display.scene, display.camera, null),
  ])
    .then(() => {
      if (disposed) return;
      performance.mark('stellune:critical-shaders-ready');
      bootStage('render-ready');
      lastNow = performance.now();
      animationFrame = requestAnimationFrame(frame);
    })
    .catch((error: unknown) => {
      if (!disposed)
        options.onError?.(
          error instanceof Error ? error.message : 'Could not prepare sky shaders.',
        );
    });
  prepareFrame(lastNow, false);
  publish();

  function resize() {
    if (disposed) return;
    width = Math.max(1, Math.floor(canvas.clientWidth));
    height = Math.max(1, Math.floor(canvas.clientHeight));
    renderer.setSize(width, height, false);
    target.setSize(canvas.width, canvas.height);
    skyTarget.setSize(target.width, target.height);
    skyDirty = true;
    for (const body of bodyMeshes) {
      body.disk.material.uniforms['viewportSize']!.value.set(target.width, target.height);
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    refreshPsf();
  }
  function refreshPsf() {
    if (!psfReady) return;
    const next = createGpuOptics(renderer, opticalMode, camera.fov, target.height, maxPointSize);
    const previous = gpuOptics;
    gpuOptics = next;
    psfFov = camera.fov;
    for (const material of pointMaterials) next.bind(material);
    previous?.dispose();
  }

  function ensureGalaxy() {
    if (!galaxy) {
      galaxy = secondary!.createMilkyWay();
      bindLighting(galaxy.material, lighting);
      eqGroup.add(galaxy.mesh);
    }
    return galaxy;
  }
  function ensureLandscape() {
    if (!landscape) {
      landscape = secondary!.createLandscape();
      landscape.position.y = -CAMERA_EYE_HEIGHT;
      scene.add(landscape);
    }
    return landscape;
  }
  function ensureGrid() {
    if (!grid) {
      grid = secondary!.createHorizontalGrid();
      overlay.add(grid);
    }
    return grid;
  }
  function ensureConstellations() {
    if (!constellation) {
      constellation = secondary!.createConstellationLines(clock.date);
      lastConstellationEpoch = clock.date.getTime();
      lineGroup.add(constellation.lines);
      overlay.add(lineGroup);
    }
    return constellation;
  }
  function updateStarLabelPositions() {
    const date = clock.date;
    for (let i = 0; i < namedStars.length; i++) {
      const direction = starDirection(namedStars[i]!, date);
      starLabelDirections[i] = direction;
      radiatorDirection.set(direction.x, direction.y, direction.z);
      labelOffset.set(Math.abs(direction.y) < 0.9 ? 0 : 1, Math.abs(direction.y) < 0.9 ? 1 : 0, 0);
      starLabelTangents[i]!.crossVectors(labelOffset, radiatorDirection).normalize();
    }
    applyStarLabelPositions();
  }
  function applyStarLabelPositions() {
    const starPixelScale = (2 * Math.tan((camera.fov * DEG) / 2) * 6000) / height;
    const offset = 60 * starPixelScale;
    for (let i = 0; i < starLabels.length; i++) {
      const direction = starLabelDirections[i]!;
      const tangent = starLabelTangents[i]!;
      starLabels[i]!.position.set(
        direction.x * 6000 + tangent.x * offset,
        direction.y * 6000 + tangent.y * offset,
        direction.z * 6000 + tangent.z * offset,
      );
      starLabels[i]!.scale.set(140 * starPixelScale, 44 * starPixelScale, 1);
    }
  }
  function updateLabelScales() {
    if (labelScaleFov === camera.fov && labelScaleHeight === height) return;
    const bodyPixelScale = (2 * Math.tan((camera.fov * DEG) / 2) * 1000) / height;
    for (const label of bodyLabels) label.scale.set(120 * bodyPixelScale, 42 * bodyPixelScale, 1);
    if (starLabels.length > 0) applyStarLabelPositions();
    labelScaleFov = camera.fov;
    labelScaleHeight = height;
  }
  function ensureLabels() {
    if (!directionLabels) {
      directionLabels = secondary!.createDirectionLabels(locale);
      overlay.add(directionLabels);
    }
    if (bodyLabels.length === 0) {
      bodyLabels = frameData.radiators.map((radiator) =>
        secondary!.createTextSprite(objectName(locale, radiator.geometry.name), {
          color: 'rgba(206,216,226,0.8)',
          fontSize: 26,
          width: 180,
          height: 64,
        }),
      );
      overlay.add(...bodyLabels);
      labelScaleFov = -1;
    }
    if (starLabels.length === 0) {
      starLabels = namedStars.map((star) =>
        secondary!.createTextSprite(objectName(locale, star.name), {
          color: 'rgba(166,185,206,0.62)',
          fontSize: 23,
          width: 200,
          height: 64,
        }),
      );
      starLabelGroup.add(...starLabels);
      starLabelTangents = namedStars.map(() => new THREE.Vector3());
      overlay.add(starLabelGroup);
      updateStarLabelPositions();
    }
  }
  function ensureSelectionMarker() {
    if (!secondaryReady || selectionMarker || !selectedId) return;
    selectionMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 0.84, 48),
      new THREE.MeshBasicMaterial({
        color: 0xa6ead7,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
        depthWrite: false,
      }),
    );
    selectionMarker.visible = false;
    overlay.add(selectionMarker);
  }
  function syncSecondaryLayers() {
    if (!secondaryReady) return;
    ensureSelectionMarker();
    if (layers.milkyWay) ensureGalaxy().mesh.visible = true;
    else if (galaxy) galaxy.mesh.visible = false;

    if (layers.landscape) ensureLandscape().visible = true;
    else if (landscape) landscape.visible = false;

    if (layers.grid) ensureGrid().visible = true;
    else if (grid) grid.visible = false;

    if (layers.constellations) ensureConstellations().lines.visible = true;
    else if (constellation) constellation.lines.visible = false;

    if (layers.labels) {
      ensureLabels();
      if (directionLabels) directionLabels.visible = true;
      starLabelGroup.visible = true;
    } else {
      if (directionLabels) directionLabels.visible = false;
      starLabelGroup.visible = false;
      bodyLabels.forEach((label) => (label.visible = false));
    }
  }
  function recalculate(date = clock.date) {
    frameData = sampleObservation(date, location, layers.atmosphere, environment.atmosphere);
    updateEquatorialTransform();
    stale = false;
  }
  function updateEquatorialTransform() {
    eqGroup.matrix.fromArray(frameData.equatorialToLocal).transpose();
    lineGroup.matrix.copy(eqGroup.matrix);
    starLabelGroup.matrix.copy(eqGroup.matrix);
  }
  function prepareFrame(now: number, advanceClock = true) {
    sourceTransmissionFrame = (sourceTransmissionFrame + 1) >>> 0;
    if (sourceTransmissionFrame === 0) {
      sourceTransmissionFrames.fill(0);
      sourceTransmissionFrame = 1;
    }
    const pixelRatio = Math.min(window.devicePixelRatio, 1.75);
    if (pixelRatio !== renderer.getPixelRatio()) {
      renderer.setPixelRatio(pixelRatio);
      resize();
    }
    const dt = Math.max(0, (now - lastNow) / 1000);
    lastNow = now;
    // Hidden pages pause sampling. The first visible frame starts a fresh delta.
    if (advanceClock && !document.hidden) clock.advance(dt, false);
    const date = clock.date;
    controller.update(Math.min(dt, 0.1));
    camera.updateMatrixWorld();
    if (stale || date.getTime() !== frameData.date.getTime()) recalculate(date);
    // The catalog transform follows each frame's UTC date, precession and nutation.
    if (
      constellation &&
      layers.constellations &&
      Math.abs(date.getTime() - lastConstellationEpoch) > 86400000
    ) {
      const previous = constellation.lines.geometry;
      constellation.lines.geometry = secondary!.createConstellationGeometry(date);
      previous.dispose();
      lastConstellationEpoch = date.getTime();
    }
    if (Math.abs(date.getTime() - lastStarEpoch) > 86400000) {
      const positions = catalog.geometry.getAttribute('position');
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i]!;
        const d = starDirection(star, date);
        positions.setXYZ(i, d.x * 6000, d.y * 6000, d.z * 6000);
      }
      positions.needsUpdate = true;
      lastStarEpoch = date.getTime();
      if (starLabels.length > 0) updateStarLabelPositions();
    }
    starLabelGroup.matrix.copy(eqGroup.matrix);
    updateLabelScales();
    const sun = frameData.radiators[0]!;
    if (!Number.isFinite(lightingEpoch) || Math.abs(date.getTime() - lightingEpoch) >= 100) {
      atmosphere.update(frameData, layers.atmosphere);
      lightingEpoch = date.getTime();
      skyDirty = true;
    }
    eqGroup.visible = true;
    if (galaxy) {
      galaxy.mesh.visible = layers.milkyWay;
      galaxy.material.uniforms['ground']!.value = layers.landscape ? 1 : 0;
    }
    if (landscape) landscape.visible = layers.landscape;
    if (grid) grid.visible = layers.grid;
    if (constellation) {
      constellation.lines.visible = layers.constellations;
      constellation.ground.value = layers.landscape ? 1 : 0;
      constellation.material.opacity = layers.atmosphere && sun.geometry.altitude > 0 ? 0.1 : 0.24;
    }
    if (directionLabels) directionLabels.visible = layers.labels;
    const pixelOmega = Math.pow((2 * Math.tan((camera.fov * DEG) / 2)) / target.height, 2);
    for (const material of pointMaterials) {
      material.uniforms['pixelOmega']!.value = pixelOmega;
      material.uniforms['atmosphere']!.value = layers.atmosphere ? 1 : 0;
      material.uniforms['ground']!.value = layers.landscape ? 1 : 0;
      material.uniforms['limitingMagnitude']!.value = limitingMagnitude;
      material.uniforms['simulationTime']!.value = now / 1000;
      material.uniforms['eyeVisibility']!.value = opticalMode === 'eye' ? 1 : 0;
      material.uniforms['refractionScale']!.value = frameData.refractionScale;
    }
    let selectedRadiator: ObservationFrame['radiators'][number] | undefined;
    if (selectedId) {
      for (let i = 0; i < frameData.radiators.length; i++) {
        const radiator = frameData.radiators[i]!;
        if (radiator.geometry.id === selectedId) {
          selectedRadiator = radiator;
          break;
        }
      }
    }
    const bodyPixelScale = (2 * Math.tan((camera.fov * DEG) / 2) * 1000) / height;
    for (let i = 0; i < frameData.radiators.length; i++) {
      const radiator = frameData.radiators[i]!;
      const body = bodyMeshes[i]!;
      body.group.visible =
        (!layers.landscape || radiator.geometry.altitude > -0.6) &&
        (i < 2 ||
          radiator.geometry.id === selectedId ||
          radiator.geometry.magnitude <= limitingMagnitude);
      body.update(radiator, camera, target.height, layers.atmosphere);
      const bodyLabel = bodyLabels[i];
      if (bodyLabel) {
        bodyLabel.visible = layers.labels && body.group.visible;
        if (selectedRadiator && selectedRadiator.geometry.id !== radiator.geometry.id) {
          selectedDirection.set(
            selectedRadiator.direction.x,
            selectedRadiator.direction.y,
            selectedRadiator.direction.z,
          );
          radiatorDirection.set(radiator.direction.x, radiator.direction.y, radiator.direction.z);
          if (selectedDirection.angleTo(radiatorDirection) < camera.fov * DEG * 0.04)
            bodyLabel.visible = false;
        }
      }
      if (bodyLabel) {
        const radiusPixels = body.disk.visible ? body.disk.scale.x / bodyPixelScale : 0;
        labelOffset
          .set(
            camera.aspect < 1 ? 0 : 65 + radiusPixels,
            camera.aspect < 1 ? 40 + radiusPixels : 20,
            0,
          )
          .applyQuaternion(camera.quaternion)
          .multiplyScalar(bodyPixelScale);
        bodyLabel.position.copy(body.group.position).add(labelOffset);
      }
    }
    updatePrecision(
      bodyMeshes.some((body) => body.group.visible && (body.detailLevel?.() ?? 0) >= 2),
    );
    const matrixElements = eqGroup.matrix.elements;
    for (let i = 0; i < starLabels.length; i++) {
      const direction = starLabelDirections[i]!;
      const worldY =
        direction.x * matrixElements[1]! +
        direction.y * matrixElements[5]! +
        direction.z * matrixElements[9]!;
      starLabels[i]!.visible =
        layers.labels &&
        (!layers.landscape || worldY > 0) &&
        (!layers.atmosphere || sun.geometry.altitude < -6);
    }
    let hasSelection = false;
    if (selectedRadiator) {
      selectedAzimuth = selectedRadiator.geometry.azimuth;
      selectedAltitude = selectedRadiator.geometry.altitude;
      hasSelection = true;
    } else if (selectedStar) {
      const years = (date.getTime() - STAR_EPOCH_MS) / JULIAN_YEAR_MS;
      const ra =
        selectedStar.ra +
        (selectedStar.pmRa * years) /
          (3600000 * 15 * Math.max(0.0001, Math.cos(selectedStar.dec * DEG)));
      const dec = selectedStar.dec + (selectedStar.pmDec * years) / 3600000;
      const raRadians = (ra * Math.PI) / 12;
      const decRadians = dec * DEG;
      const cosDec = Math.cos(decRadians);
      const point = selectionPosition
        .set(cosDec * Math.cos(raRadians), cosDec * Math.sin(raRadians), Math.sin(decRadians))
        .applyMatrix4(eqGroup.matrix);
      selectedAzimuth = (((Math.atan2(point.x, -point.z) * RAD) % 360) + 360) % 360;
      selectedAltitude = apparentAltitude(Math.asin(THREE.MathUtils.clamp(point.y, -1, 1)) * RAD);
      hasSelection = true;
    }
    if (tracking && hasSelection) {
      controller.lookAtAzAlt(selectedAzimuth, selectedAltitude, trackingCentered);
      const azimuthError = Math.abs(
        ((controller.getAzimuthDegrees() - selectedAzimuth + 540) % 360) - 180,
      );
      if (
        Math.max(azimuthError, Math.abs(controller.getAltitudeDegrees() - selectedAltitude)) <
        Math.max(1e-5, camera.fov * 0.001)
      )
        trackingCentered = true;
      camera.updateMatrixWorld();
    }
    if (selectionMarker)
      selectionMarker.visible =
        hasSelection &&
        (!selectedRadiator ||
          (Math.tan(selectedRadiator.geometry.angularRadius) * height) /
            (2 * Math.tan((camera.fov * DEG) / 2)) <
            24);
    if (hasSelection && selectionMarker) {
      const az = selectedAzimuth * DEG,
        alt = selectedAltitude * DEG;
      selectionMarker.position
        .set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt))
        .multiplyScalar(950);
      selectionMarker.quaternion.copy(camera.quaternion);
      selectionMarker.scale.setScalar((Math.tan((camera.fov * DEG) / 2) * 950 * 24) / height);
    }
    if (Math.abs(camera.fov - psfFov) > camera.fov * 0.03) refreshPsf();
    let desiredExposure = 12000 * 2 ** exposureBias;
    let sourceGazeRadiance = 0;
    // Field metering follows resolved radiance. Incoming flux remains untouched.
    for (let i = 0; i < frameData.radiators.length; i++) {
      const radiator = frameData.radiators[i]!;
      if (radiator.geometry.altitude < 0 && layers.landscape) continue;
      meteringWorld
        .set(radiator.direction.x, radiator.direction.y, radiator.direction.z)
        .multiplyScalar(1000);
      meteringView.copy(meteringWorld).applyMatrix4(camera.matrixWorldInverse);
      if (meteringView.z >= 0) continue;
      meteringProjected.copy(meteringWorld).project(camera);
      if (Math.abs(meteringProjected.x) > 1.2 || Math.abs(meteringProjected.y) > 1.2) continue;
      const fraction = radiator.geometry.angularRadius / (camera.fov * DEG);
      const weight = THREE.MathUtils.smoothstep(fraction, 0.01, 0.09);
      if (weight <= 0) continue;
      let transR = 1,
        transG = 1,
        transB = 1;
      if (layers.atmosphere) {
        const offset = sourceTransmission(radiator, i);
        transR = sourceTransmissions[offset]!;
        transG = sourceTransmissions[offset + 1]!;
        transB = sourceTransmissions[offset + 2]!;
      }
      const throughput = transR * 0.2126 + transG * 0.7152 + transB * 0.0722;
      const meanRadiance =
        (radiator.irradiance * throughput * radiator.visibility) /
        (Math.PI * radiator.geometry.angularRadius ** 2);
      if (meanRadiance < 1e-9) continue;
      sourceGazeRadiance += meanRadiance * weight;
      const surfaceExposure = (0.3 / meanRadiance) * 2 ** exposureBias;
      desiredExposure = Math.min(
        desiredExposure,
        1 / ((1 - weight) / desiredExposure + weight / surfaceExposure),
      );
    }
    preparedFrame.dt = dt;
    preparedFrame.desiredExposure = desiredExposure;
    preparedFrame.sourceGazeRadiance = sourceGazeRadiance;
  }
  function frame(now: number) {
    if (disposed) return;
    prepareFrame(now);
    for (const body of bodyMeshes) body.render?.(renderer);
    const lunarFlux = bodyMeshes[1]?.spectralFlux?.();
    if (lunarFlux) atmosphere.setLunarFlux(lunarFlux);
    const dt = preparedFrame.dt;
    const desiredExposure = preparedFrame.desiredExposure;
    const sourceGazeRadiance = preparedFrame.sourceGazeRadiance;
    atmosphere.renderColor(renderer);
    if (skyDirty || skyFov !== camera.fov || !skyRotation.equals(camera.quaternion)) {
      renderer.setRenderTarget(skyTarget);
      renderer.clear();
      renderer.render(atmosphereScene, camera);
      skyRotation.copy(camera.quaternion);
      skyFov = camera.fov;
      skyDirty = false;
      skyRenders++;
    }
    const meterTexture = meter.update(
      renderer,
      skyTarget.texture,
      dt,
      exposureBias,
      desiredExposure,
      sourceGazeRadiance,
      opticalMode === 'eye',
    );
    display.material.uniforms['skyMeter']!.value = meterTexture;
    display.material.uniforms['physicalSky']!.value = skyTarget.texture;
    display.material.uniforms['eyeVision']!.value = opticalMode === 'eye' ? 1 : 0;
    if (landscape) {
      const terrain = landscape.userData['terrainMaterial'] as THREE.ShaderMaterial;
      terrain.uniforms['skyMeter']!.value = meterTexture;
      const direct = terrain.uniforms['directIrradiance']!.value as THREE.Vector3;
      direct.set(0, 0, 0);
      for (let i = 0; i < 2; i++) {
        const r = frameData.radiators[i]!;
        const mu = Math.max(
          0,
          r.physicalCenter.y /
            Math.hypot(r.physicalCenter.x, r.physicalCenter.y, r.physicalCenter.z),
        );
        if (mu <= 0) continue;
        let transR = 1,
          transG = 1,
          transB = 1;
        if (layers.atmosphere) {
          const offset = sourceTransmission(r, i);
          transR = sourceTransmissions[offset]!;
          transG = sourceTransmissions[offset + 1]!;
          transB = sourceTransmissions[offset + 2]!;
        }
        const flux = r.irradiance * r.visibility * mu;
        direct.x += flux * transR;
        direct.y += flux * transG;
        direct.z += flux * transB;
      }
    }
    renderedFrames++;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(display.scene, display.camera);
    renderer.clearDepth();
    renderer.render(overlay, camera);
    if (!secondaryFrame) {
      canvas.dataset['sceneReady'] = 'true';
      bootStage('sky-visible');
      performance.mark('first-correct-sky');
      performance.measure('stellune:navigation-to-first-sky', {
        start: 0,
        end: 'first-correct-sky',
      });
      // Schedule from the rendered frame so the browser can paint the core first.
      secondaryFrame = requestAnimationFrame(() => {
        if (disposed) return;
        void import('@engine/scene/secondaryLayers')
          .then((module) => {
            if (disposed) return;
            secondary = module;
            secondaryReady = true;
            syncSecondaryLayers();
            canvas.dataset['layersReady'] = 'true';
            bootStage('enhanced');
          })
          .catch((error: unknown) => {
            if (!disposed)
              options.onError?.(
                error instanceof Error ? error.message : 'Could not load additional sky layers.',
              );
          });
        options.onFirstFrame?.();
        performance.mark('stellune:interactive');
        psfFrame = requestAnimationFrame(() => {
          if (disposed) return;
          psfReady = true;
          refreshPsf();
          canvas.dataset['psfReady'] = 'true';
        });
      });
    }
    if (now - lastSnapshot > 200) {
      publish();
      lastSnapshot = now;
    }
    animationFrame = requestAnimationFrame(frame);
  }
  function getSelected(): SelectedObject | null {
    if (!selectedId) return null;
    let body: BodyPosition | undefined;
    for (let i = 0; i < frameData.radiators.length; i++) {
      const candidate = frameData.radiators[i]!.geometry;
      if (candidate.id === selectedId) {
        body = candidate;
        break;
      }
    }
    if (body) return { ...body, id: body.id, kind: 'body' };
    const star = selectedStar;
    if (!star) return null;
    const d = starDirection(star, clock.date);
    const p = selectionPosition.set(d.x, d.y, d.z).applyMatrix4(eqGroup.matrix);
    return {
      id: selectedId,
      name: star.name,
      kind: 'star',
      magnitude: star.magnitude,
      ra: star.ra,
      dec: star.dec,
      azimuth: (((Math.atan2(p.x, -p.z) * RAD) % 360) + 360) % 360,
      altitude: apparentAltitude(Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)) * RAD),
    };
  }
  function apparentAltitude(altitude: number) {
    return altitude + (layers.atmosphere ? Refraction('normal', altitude) : 0);
  }
  function publish() {
    options.onSnapshot?.({
      date: clock.date,
      location: { ...location },
      bodies: frameData.radiators.map((r) => r.geometry),
      selected: getSelected(),
      azimuth: controller.getAzimuthDegrees(),
      altitude: controller.getAltitudeDegrees(),
      fov: controller.getFov(),
      timeScale: clock.speed,
      siderealHours: localSiderealHours(clock.date, location),
      moonPhase: moonPhaseName(clock.date),
      eclipseVisibility: frameData.solarVisibility,
    });
  }
  function pointerDown(event: PointerEvent) {
    if (event.button === 0) pointerStart = { x: event.clientX, y: event.clientY };
  }
  function pointerUp(event: PointerEvent) {
    if (
      !pointerStart ||
      Math.hypot(pointerStart.x - event.clientX, pointerStart.y - event.clientY) > 5
    ) {
      pointerStart = null;
      return;
    }
    pointerStart = null;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
    let closest = 0.04,
      id: string | null = null;
    const consider = (candidateId: string, p: THREE.Vector3) => {
      const local = p.clone().applyMatrix4(camera.matrixWorldInverse);
      if (local.z >= 0) return;
      const projected = p.clone().project(camera);
      if (projected.z > 1) return;
      const distance = Math.hypot((projected.x - x) * camera.aspect, projected.y - y);
      if (distance < closest) {
        closest = distance;
        id = candidateId;
      }
    };
    frameData.radiators.forEach((r) =>
      consider(
        r.geometry.id,
        new THREE.Vector3(r.direction.x, r.direction.y, r.direction.z).multiplyScalar(1000),
      ),
    );
    for (const star of stars)
      if (star.magnitude < 4.5) {
        const d = starDirection(star, clock.date);
        const p = new THREE.Vector3(d.x, d.y, d.z)
          .applyMatrix4(eqGroup.matrix)
          .multiplyScalar(6000);
        if (!layers.landscape || p.y > 0) consider(`star:${star.hip}`, p);
      }
    if (id) {
      setSelectedId(id);
      options.onSelect?.(id);
      publish();
    }
  }
  function contextLost(event: Event) {
    event.preventDefault();
    options.onError?.('WebGL context lost. Reload the page to restore your observation.');
  }
  function visibilityChanged() {
    lastNow = performance.now();
  }
  return {
    lightingDiagnostics() {
      return {
        ...meter.inspect(renderer),
        extinction550Magnitude: extinction550Magnitude(compiledAtmosphere),
        atmosphericObservation,
        reconstructionAssumptions,
        skyRenders,
        frames: renderedFrames,
        integrations: bodyMeshes.reduce((sum, body) => sum + body.photometryStats.integrations, 0),
        textureProjections: bodyMeshes.reduce(
          (sum, body) => sum + body.photometryStats.textureProjections,
          0,
        ),
      };
    },
    setDate(date) {
      clock.setDate(date);
      lightingEpoch = NaN;
      stale = true;
      recalculate();
      publish();
    },
    setPlanetaryAsset(asset) {
      sampleObservation.setAsset(asset);
      stale = true;
      recalculate();
      publish();
    },
    setTimeScale(rate) {
      clock.setSpeed(rate);
      publish();
    },
    setLocation(value) {
      location = validateLocation(value);
      environment = createObservationEnvironment({
        ...environment,
        atmosphere: createAtmosphereOpticalState({
          ...environment.atmosphere,
          observerAltitudeKm: Math.max(0, Math.min(100, location.elevation / 1000)),
        }),
      });
      compiledAtmosphere = compileOpticalAtmosphere(environment.atmosphere);
      rebuildTransmissionCoefficients();
      atmosphere.setEnvironment(environment);
      lighting.observerRadius.value = PLANET_RADIUS_KM + environment.atmosphere.observerAltitudeKm;
      lightingEpoch = NaN;
      stale = true;
      recalculate();
      publish();
    },
    setEnvironment(value) {
      environment = createObservationEnvironment({
        ...value,
        atmosphere: createAtmosphereOpticalState({
          ...value.atmosphere,
          observerAltitudeKm: Math.max(0, Math.min(100, location.elevation / 1000)),
        }),
      });
      compiledAtmosphere = compileOpticalAtmosphere(environment.atmosphere);
      rebuildTransmissionCoefficients();
      atmosphere.setEnvironment(environment);
      lighting.transportCloudDepth.value = environment.clouds.opticalDepth;
      lightingEpoch = NaN;
      skyDirty = true;
      stale = true;
      atmosphericObservation = null;
      reconstructionAssumptions = [];
    },
    setAtmosphericObservation(observation) {
      const reconstruction = reconstructOpticalAtmosphere(
        observation,
        environment.atmosphere.observerAltitudeKm,
        environment.atmosphere,
      );
      environment = createObservationEnvironment({
        ...environment,
        atmosphere: reconstruction.state,
      });
      compiledAtmosphere = compileOpticalAtmosphere(environment.atmosphere);
      rebuildTransmissionCoefficients();
      atmosphere.setEnvironment(environment);
      atmosphericObservation = observation;
      reconstructionAssumptions = reconstruction.assumptions;
      lightingEpoch = NaN;
      skyDirty = true;
      stale = true;
      return reconstruction;
    },
    setLayers(value) {
      layers = { ...layers, ...value };
      lighting.transportEnabled.value = layers.atmosphere ? 1 : 0;
      lightingEpoch = NaN;
      stale = true;
      syncSecondaryLayers();
    },
    setLocale(value) {
      if (locale === value) return;
      locale = value;
      for (const label of [...bodyLabels, ...starLabels]) {
        label.parent?.remove(label);
        if (label instanceof THREE.Sprite) {
          label.material.map?.dispose();
          label.material.dispose();
        }
      }
      bodyLabels = [];
      starLabels = [];
      if (directionLabels) {
        directionLabels.parent?.remove(directionLabels);
        disposeObjectTree(directionLabels);
        directionLabels = null;
      }
      if (secondaryReady && layers.labels) ensureLabels();
    },
    setOptics(mode) {
      opticalMode = mode;
      refreshPsf();
    },
    setExposure(ev) {
      if (Number.isFinite(ev)) exposureBias = THREE.MathUtils.clamp(ev, -6, 6);
    },
    setLimitingMagnitude(value) {
      if (Number.isFinite(value)) limitingMagnitude = THREE.MathUtils.clamp(value, 0, 6.5);
    },
    selectObject(id) {
      setSelectedId(id);
      ensureSelectionMarker();
      tracking = false;
      publish();
    },
    focusObject(id) {
      setSelectedId(id);
      ensureSelectionMarker();
      tracking = true;
      trackingCentered = false;
      const selected = getSelected();
      if (selected) controller.lookAtAzAlt(selected.azimuth, selected.altitude);
      publish();
    },
    zoomObject(id) {
      const radiator = frameData.radiators.find((r) => r.geometry.id === id);
      if (!radiator) return;
      setSelectedId(id);
      ensureSelectionMarker();
      tracking = true;
      trackingCentered = true;
      const world = radiator.planet;
      let angularRadius = radiator.geometry.angularRadius;
      if (world) {
        const radii = world.asset.shape.referenceEllipsoid.radiiMeters;
        const extent = Math.max(
          Math.max(...radii) +
            Math.max(
              0,
              ...(world.asset.atmosphere?.layers.map((layer) => layer.topAltitudeMeters) ?? []),
            ),
          world.asset.rings?.outerRadiusMeters ?? 0,
        );
        angularRadius = Math.atan(
          extent / Math.hypot(world.observer.x, world.observer.y, world.observer.z),
        );
      }
      controller.lookAtAzAlt(radiator.geometry.azimuth, radiator.geometry.altitude, true);
      controller.setFov(objectFov(angularRadius, camera.aspect));
      publish();
    },
    setFov(value) {
      controller.setFov(value);
    },
    setView(azimuth, altitude, fov) {
      if (![azimuth, altitude, fov].every(Number.isFinite)) {
        throw new RangeError('Camera direction and FOV must be finite numbers.');
      }
      tracking = false;
      controller.lookAtAzAlt(azimuth, altitude, true);
      controller.setFov(fov, true);
      refreshPsf();
      publish();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      planetaryAbort.abort();
      precisionRequest?.abort();
      canvas.dataset['sceneReady'] = 'false';
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(secondaryFrame);
      cancelAnimationFrame(psfFrame);
      resizeObserver.disconnect();
      controller.dispose();
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointerup', pointerUp);
      canvas.removeEventListener('webglcontextlost', contextLost);
      document.removeEventListener('visibilitychange', visibilityChanged);
      disposeObjectTree(scene);
      disposeObjectTree(atmosphereScene);
      disposeObjectTree(overlay);
      disposeObjectTree(display.scene);
      psf?.dispose();
      gpuOptics?.dispose();
      target.dispose();
      skyTarget.dispose();
      meter.dispose();
      atmosphere.disposeColor();
      renderer.dispose();
    },
  };
}
