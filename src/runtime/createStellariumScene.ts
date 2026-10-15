import * as THREE from 'three';
import { DEG } from '../core/math/math.ts';
import { SimulationClock } from './state/clock.ts';
import { LOCATIONS } from '../science/astronomy/observers.ts';
import {
  localSiderealHours,
  moonPhaseName,
  validateLocation,
} from '../science/astronomy/ephemeris.ts';
import { createObservationRuntime } from './simulation/observation.ts';
import { createObservationEnvironment } from '../observation/environment/state.ts';
import {
  createAtmosphereOpticalState,
  PLANET_RADIUS_KM,
} from '../science/atmosphere/models/state.ts';
import { extinction550Magnitude } from '../science/atmosphere/transport/transmittance.ts';
import { reconstructOpticalAtmosphere } from '../science/atmosphere/reconstruction.ts';
import type { ObservationFrame } from '../observation/pipeline/model.ts';
import type { OpticalMode } from '../science/optics/psf.ts';
import type { ObservationEnvironment } from '../observation/environment/state.ts';
import type { AtmosphericObservation } from '../data/schemas/atmosphere.ts';
import { StellariumCameraController } from '../rendering/camera/controller.ts';
import { createAtmosphere } from '../rendering/physicalSky.ts';
import { createPointSources, createDisplayPass } from '../rendering/radiance.ts';
import { createAnalyticBody } from '../rendering/analyticBodies.ts';
import { createPlanetaryResources } from './planetaryResources.ts';
import { createLightingUniforms, bindLighting } from '../rendering/lighting.ts';
import { createSkyMeter } from '../rendering/skyMeter.ts';
import { disposeObjectTree } from '../adapters/three/dispose.ts';
import { stars } from '../data/catalogs/stars.ts';
import { starDirection } from '../science/astronomy/stars.ts';
import { compilePass } from '../rendering/warmup.ts';
import { createGpuTimer } from '../rendering/gpu/timer.ts';
import type { SceneLayers, StellariumSceneApi, SceneOptions, BootStage } from './api.ts';
export type {
  SceneLayers,
  SelectedObject,
  SceneSnapshot,
  StellariumSceneApi,
  SceneOptions,
  BootStage,
} from './api.ts';
import { createSourceTransmission } from './simulation/sourceTransmission.ts';
import { createSecondaryScene } from './scene/secondaryScene.ts';
import { createViewport } from './scene/viewport.ts';
import { createExposure } from './scene/exposure.ts';
import { createSelection } from './scene/selection.ts';
import { createPresentation } from './scene/presentation.ts';

const DAY_MS = 86_400_000;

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
  let disposed = false;
  let stale = true;
  const simulation = createObservationRuntime();
  const planetaryResources = createPlanetaryResources((asset) => {
    simulation.setAsset(asset);
    stale = true;
  });
  const observerAltitudeKm = () => Math.max(0, Math.min(100, location.elevation / 1000));
  function forObserver(value: Partial<ObservationEnvironment> = {}) {
    return createObservationEnvironment({
      ...value,
      atmosphere: createAtmosphereOpticalState({
        ...value.atmosphere,
        observerAltitudeKm: observerAltitudeKm(),
      }),
    });
  }
  let environment = forObserver(options.environment);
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
    void import('../adapters/spice/kernel.ts')
      .then((module) => module.loadSpiceEphemeris('/planetary/kernels', request.signal))
      .then((provider) => {
        if (disposed || request.signal.aborted) return;
        precisionReady = true;
        simulation.setSpice(provider);
        stale = true;
      })
      .catch(() => {
        if (!request.signal.aborted) precisionRetryAt = performance.now() + 30000;
      })
      .finally(() => {
        if (precisionRequest === request) precisionRequest = undefined;
      });
  }
  let observationSnapshot = simulation.evaluate(
    clock.date,
    location,
    layers.atmosphere,
    environment,
  );
  let frameData: ObservationFrame = observationSnapshot.frame;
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
  // Three's WebGLRenderer requires WebGL 2; the external typings still include WebGL 1.
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const gpuTimer = createGpuTimer(gl);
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
    selection.stopTracking();
  };
  controller.isTracking = () => selection.tracking;
  const atmosphere = createAtmosphere();
  atmosphere.setEnvironment(environment);
  const lighting = createLightingUniforms(location.elevation, atmosphere.transmission);
  lighting.transportCloudDepth.value = environment.clouds.opticalDepth;
  const transmission = createSourceTransmission(environment, frameData.radiators.length);
  let atmosphericObservation: AtmosphericObservation | null = null;
  let reconstructionAssumptions: readonly string[] = [];

  function applyEnvironment(next: ObservationEnvironment) {
    environment = next;
    transmission.setEnvironment(environment);
    atmosphere.setEnvironment(environment);
    lighting.observerRadius.value = PLANET_RADIUS_KM + environment.atmosphere.observerAltitudeKm;
    lighting.transportCloudDepth.value = environment.clouds.opticalDepth;
    lightingEpoch = NaN;
    skyDirty = stale = true;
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
  const bodyMeshes = frameData.radiators.map((radiator) =>
    createAnalyticBody(radiator, planetaryResources),
  );
  for (const body of bodyMeshes)
    body.disk.material.uniforms['skyRadiance']!.value = skyTarget.texture;
  const pointMaterials = [catalog.material, ...bodyMeshes.map((body) => body.point.material)];
  for (const material of pointMaterials) {
    bindLighting(material, lighting);
    material.uniforms['visibilitySkyView']!.value = atmosphere.skyView;
  }
  for (const body of bodyMeshes) bindLighting(body.disk.material, lighting);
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
  let firstFrame: ReturnType<StellariumSceneApi['performanceDiagnostics']>['firstFrame'] = null;
  let animationFrame = 0;
  let secondaryFrame = 0;
  let psfFrame = 0;
  let lastNow = performance.now();
  let lastSnapshot = 0,
    lastStarEpoch = clock.date.getTime();
  let pointerStart: { x: number; y: number } | null = null;
  const viewport = createViewport({
    canvas,
    renderer,
    camera,
    target,
    skyTarget,
    bodyMeshes,
    pointMaterials,
    maxPointSize,
    get opticalMode() {
      return opticalMode;
    },
    onResize() {
      skyDirty = true;
    },
  });
  const visuals = createSecondaryScene({
    scene,
    overlay,
    eqGroup,
    lineGroup,
    camera,
    lighting,
    get frame() {
      return frameData;
    },
    get date() {
      return clock.date;
    },
    get layers() {
      return layers;
    },
    get locale() {
      return locale;
    },
    get selectedId() {
      return selection.id;
    },
    get height() {
      return viewport.height;
    },
  });
  const selection = createSelection({
    canvas,
    camera,
    controller,
    eqGroup,
    visuals,
    get frame() {
      return frameData;
    },
    get date() {
      return clock.date;
    },
    get layers() {
      return layers;
    },
    get height() {
      return viewport.height;
    },
  });
  const exposure = createExposure({
    camera,
    transmission,
    get frame() {
      return frameData;
    },
    get layers() {
      return layers;
    },
    get landscape() {
      return visuals.landscape;
    },
    get exposureBias() {
      return exposureBias;
    },
  });
  const presentation = createPresentation({
    camera,
    target,
    eqGroup,
    bodyMeshes,
    pointMaterials,
    visuals,
    updatePrecision,
    get frame() {
      return frameData;
    },
    get layers() {
      return layers;
    },
    get selectedId() {
      return selection.id;
    },
    get height() {
      return viewport.height;
    },
    get opticalMode() {
      return opticalMode;
    },
    get limitingMagnitude() {
      return limitingMagnitude;
    },
  });
  const resizeObserver = new ResizeObserver(() => {
    if (!disposed) viewport.resize();
  });
  resizeObserver.observe(canvas);
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('webglcontextlost', contextLost);
  document.addEventListener('visibilitychange', visibilityChanged);
  updateEquatorialTransform();
  viewport.resize();
  viewport.apply();
  canvas.dataset['sceneReady'] = 'false';
  canvas.dataset['layersReady'] = 'false';
  canvas.dataset['psfReady'] = 'false';
  performance.mark('stellune:core-scene-ready');
  // Let the caller attach saved view/optics first, then compile the configured passes.
  void Promise.resolve()
    .then(() => {
      if (disposed) return;
      prepareFrame(performance.now(), false);
      return Promise.all([
        ...bodyMeshes.map((body) => body.compile?.(renderer)),
        atmosphere.compile(renderer),
        meter.compile(renderer),
        compilePass(renderer, atmosphereScene, camera, skyTarget),
        compilePass(renderer, scene, camera, target),
        compilePass(renderer, display.scene, display.camera, null),
      ]);
    })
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

  function recalculate(date = clock.date) {
    observationSnapshot = simulation.evaluate(date, location, layers.atmosphere, environment);
    frameData = observationSnapshot.frame;
    transmission.invalidate(frameData.radiators.length);
    updateEquatorialTransform();
    stale = false;
  }
  function updateEquatorialTransform() {
    eqGroup.matrix.fromArray(frameData.equatorialToLocal).transpose();
    lineGroup.matrix.copy(eqGroup.matrix);
    visuals.starLabelGroup.matrix.copy(eqGroup.matrix);
  }
  function prepareFrame(now: number, advanceClock = true) {
    viewport.apply();
    const dt = Math.max(0, (now - lastNow) / 1000);
    lastNow = now;
    // Hidden pages pause sampling. The first visible frame starts a fresh delta.
    if (advanceClock && !document.hidden) clock.advance(dt, false);
    const date = clock.date;
    controller.update(Math.min(dt, 0.1));
    camera.updateMatrixWorld();
    if (stale || date.getTime() !== frameData.date.getTime()) recalculate(date);
    updateCatalog(date);
    if (!Number.isFinite(lightingEpoch) || Math.abs(date.getTime() - lightingEpoch) >= 100) {
      atmosphere.update(frameData, layers.atmosphere);
      lightingEpoch = date.getTime();
      skyDirty = true;
    }
    const selected = selection.findRadiator(selection.id);
    presentation.update(now, selected);
    selection.update(date, selected);
    if (Math.abs(camera.fov - viewport.psfFov) > camera.fov * 0.03) viewport.refreshPsf();
    exposure.update(dt);
  }

  function updateCatalog(date: Date) {
    visuals.updateCatalog(date);
    if (Math.abs(date.getTime() - lastStarEpoch) > DAY_MS) {
      const positions = catalog.geometry.getAttribute('position');
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i]!;
        const d = starDirection(star, date);
        positions.setXYZ(i, d.x * 6000, d.y * 6000, d.z * 6000);
      }
      positions.needsUpdate = true;
      lastStarEpoch = date.getTime();
      if (visuals.starLabels.length > 0) visuals.updateStarLabelPositions();
    }
  }

  function renderScenePass(name: string, pass: THREE.Scene, destination: THREE.WebGLRenderTarget) {
    const query = gpuTimer.begin(name);
    renderer.setRenderTarget(destination);
    renderer.clear();
    renderer.render(pass, camera);
    gpuTimer.end(query);
  }

  function scheduleEnhancements() {
    if (secondaryFrame) return;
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
      void import('../rendering/secondaryLayers.ts')
        .then((module) => {
          if (disposed) return;
          visuals.install(module);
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
        viewport.enableOptics();
        canvas.dataset['psfReady'] = 'true';
      });
    });
  }

  function frame(now: number) {
    if (disposed) return;
    gpuTimer.poll();
    const first = firstFrame === null;
    const start = first ? performance.now() : 0;
    const programsBefore = first ? (renderer.info.programs?.length ?? 0) : 0;
    const programIds = first ? new Set(renderer.info.programs?.map((program) => program.id)) : null;
    prepareFrame(now);
    const preparedAt = first ? performance.now() : 0;
    for (const body of bodyMeshes) body.render?.(renderer, gpuTimer);
    const planetaryAt = first ? performance.now() : 0;
    const lunarFlux = bodyMeshes[1]?.spectralFlux?.();
    if (lunarFlux) atmosphere.setLunarFlux(lunarFlux);
    atmosphere.renderColor(renderer, gpuTimer);
    if (skyDirty || skyFov !== camera.fov || !skyRotation.equals(camera.quaternion)) {
      renderScenePass('sky-view', atmosphereScene, skyTarget);
      skyRotation.copy(camera.quaternion);
      skyFov = camera.fov;
      skyDirty = false;
      skyRenders++;
    }
    const atmosphereAt = first ? performance.now() : 0;
    const meterQuery = gpuTimer.begin('sky-meter');
    const meterTexture = meter.update(
      renderer,
      skyTarget.texture,
      exposure.prepared.dt,
      exposureBias,
      exposure.prepared.desiredExposure,
      exposure.prepared.sourceGazeRadiance,
      opticalMode === 'eye',
    );
    gpuTimer.end(meterQuery);
    const meterAt = first ? performance.now() : 0;
    display.material.uniforms['skyMeter']!.value = meterTexture;
    display.material.uniforms['physicalSky']!.value = skyTarget.texture;
    display.material.uniforms['eyeVision']!.value = opticalMode === 'eye' ? 1 : 0;
    exposure.updateTerrain(meterTexture);
    renderedFrames++;
    renderScenePass('scene', scene, target);
    const sceneAt = first ? performance.now() : 0;
    const displayQuery = gpuTimer.begin('perception');
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(display.scene, display.camera);
    gpuTimer.end(displayQuery);
    const overlayQuery = gpuTimer.begin('overlay');
    renderer.clearDepth();
    renderer.render(overlay, camera);
    gpuTimer.end(overlayQuery);
    if (first) {
      const end = performance.now();
      firstFrame = {
        cpuMs: end - start,
        prepareMs: preparedAt - start,
        planetaryMs: planetaryAt - preparedAt,
        atmosphereMs: atmosphereAt - planetaryAt,
        meterMs: meterAt - atmosphereAt,
        sceneMs: sceneAt - meterAt,
        displayMs: end - sceneAt,
        programsBefore,
        programsAfter: renderer.info.programs?.length ?? 0,
        newPrograms:
          renderer.info.programs
            ?.filter((program) => !programIds!.has(program.id))
            .map((program) => program.name) ?? [],
      };
      performance.measure('stellune:first-frame-cpu', { start, end });
    }
    scheduleEnhancements();
    if (now - lastSnapshot > 200) {
      publish();
      lastSnapshot = now;
    }
    animationFrame = requestAnimationFrame(frame);
  }
  function publish() {
    options.onSnapshot?.({
      date: clock.date,
      location: { ...location },
      bodies: frameData.radiators.map((r) => r.geometry),
      selected: selection.getSelected(),
      azimuth: controller.getAzimuthDegrees(),
      altitude: controller.getAltitudeDegrees(),
      fov: controller.getFov(),
      projection: controller.getProjection(),
      cameraMode: controller.getCameraMode(),
      roll: controller.getRollDegrees(),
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
    const id = selection.pick(event.clientX, event.clientY);
    if (!id) return;
    selection.setId(id);
    options.onSelect?.(id);
    publish();
  }

  function contextLost(event: Event) {
    event.preventDefault();
    options.onError?.('WebGL context lost. Reload the page to restore your observation.');
  }
  function visibilityChanged() {
    lastNow = performance.now();
  }
  return {
    observationSnapshot() {
      if (stale) recalculate();
      return observationSnapshot;
    },
    setGpuTiming(enabled) {
      gpuTimer.setEnabled(enabled);
    },
    performanceDiagnostics() {
      return {
        transport: {
          integrations: transmission.integrations,
          exposureEvaluations: exposure.evaluations,
        },
        ...viewport.inspect(),
        atmosphere: { ...atmosphere.renderStats },
        firstFrame,
        gpu: gpuTimer.inspect(),
      };
    },
    lightingDiagnostics() {
      return {
        ...meter.inspect(renderer),
        extinction550Magnitude: extinction550Magnitude(transmission.compiled),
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
      planetaryResources.setAsset(asset);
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
      applyEnvironment(forObserver(environment));
      recalculate();
      publish();
    },
    setEnvironment(value) {
      applyEnvironment(forObserver(value));
      atmosphericObservation = null;
      reconstructionAssumptions = [];
    },
    setAtmosphericObservation(observation) {
      const reconstruction = reconstructOpticalAtmosphere(
        observation,
        environment.atmosphere.observerAltitudeKm,
        environment.atmosphere,
      );
      applyEnvironment(
        createObservationEnvironment({
          ...environment,
          atmosphere: reconstruction.state,
        }),
      );
      atmosphericObservation = observation;
      reconstructionAssumptions = reconstruction.assumptions;
      return reconstruction;
    },
    setLayers(value) {
      layers = { ...layers, ...value };
      lighting.transportEnabled.value = layers.atmosphere ? 1 : 0;
      lightingEpoch = NaN;
      stale = true;
      visuals.sync();
    },
    setLocale(value) {
      if (locale === value) return;
      locale = value;
      visuals.setLocale();
    },
    setOptics(mode) {
      opticalMode = mode;
      viewport.refreshPsf();
    },
    setExposure(ev) {
      if (Number.isFinite(ev)) exposureBias = THREE.MathUtils.clamp(ev, -6, 6);
    },
    setLimitingMagnitude(value) {
      if (Number.isFinite(value)) limitingMagnitude = THREE.MathUtils.clamp(value, 0, 6.5);
    },
    selectObject(id) {
      selection.setId(id);
      visuals.ensureSelectionMarker();
      selection.stopTracking();
      publish();
    },
    focusObject(id) {
      selection.setId(id);
      visuals.ensureSelectionMarker();
      selection.focus();
      publish();
    },
    zoomObject(id) {
      if (selection.zoom(id)) publish();
    },
    setProjection(value) {
      if (value === controller.getProjection()) return;
      controller.setProjection(value);
      skyDirty = true;
      visuals.invalidateScale();
      viewport.refreshPsf();
      publish();
    },
    setCameraMode(value) {
      controller.setCameraMode(value);
      skyDirty = true;
      publish();
    },
    setRoll(value) {
      controller.setRoll(value, true);
      skyDirty = true;
      publish();
    },
    setFov(value) {
      controller.setFov(value);
    },
    setView(azimuth, altitude, fov) {
      if (![azimuth, altitude, fov].every(Number.isFinite)) {
        throw new RangeError('Camera direction and FOV must be finite numbers.');
      }
      selection.stopTracking();
      controller.lookAtAzAlt(azimuth, altitude, true);
      controller.setFov(fov, true);
      viewport.refreshPsf();
      publish();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      simulation.dispose();
      planetaryResources.dispose();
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
      viewport.dispose();
      target.dispose();
      skyTarget.dispose();
      meter.dispose();
      atmosphere.disposeColor();
      gpuTimer.dispose();
      renderer.dispose();
    },
  };
}
