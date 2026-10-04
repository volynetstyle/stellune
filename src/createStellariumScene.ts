import * as THREE from "three";
import { Refraction } from "astronomy-engine";
import { SimulationClock } from "./astronomy/clock";
import {
  LOCATIONS,
  localSiderealHours,
  moonPhaseName,
  validateLocation,
} from "./astronomy/ephemeris";
import type { BodyPosition, ObserverLocation } from "./astronomy/ephemeris";
import { createObservationSampler } from "./observation/model";
import type { ObservationFrame } from "./observation/model";
import type { WeatherSample } from "./weather/model";
import { createOpticalAtmosphere, directTransmission, DEFAULT_DISPLAY_PROFILE, validDisplayProfile, type DisplayProfile } from "./observation/lighting";
import { createLightingUniforms, updateLightingUniforms, bindLighting } from "./scene/lighting";
import type { OpticalMode } from "./observation/index";
import { StellariumCameraController } from "./scene/camera";
import { humanVerticalFov, gazeWeightedRadiance } from "./observation/view";
import { createAngularProjection, DEFAULT_CALIBRATION, projectDirection, projectionJacobian, unprojectDirection, validCalibration,
  type DisplayCalibration, type ProjectionMode } from "./observation/projection";
import { bindAngularMaterial, bindAngularTree, createProjectionUniforms, updateProjectionUniforms } from "./scene/projection";
import { createAtmosphere } from "./scene/sky";
import { createSkyMeter, type AtmosphereDiagnostics } from "./scene/skyMeter";
import type * as SecondaryLayers from "./scene/secondaryLayers";
import {
  createPointSources,
  createDefaultPsfTexture,
  createPsfTexture,
  createDisplayPass,
} from "./scene/radiance";
import { createAnalyticBody } from "./scene/analyticBodies";
import { stars, starByHip, starDirection } from "./scene/catalog";
import { disposeObjectTree } from "./scene/dispose";
import { DEG, RAD } from "./scene/math";
import { objectName, type Locale } from "./i18n/locale";

export interface SceneLayers {
  atmosphere: boolean;
  constellations: boolean;
  grid: boolean;
  landscape: boolean;
  labels: boolean;
  milkyWay: boolean;
}
export interface SelectedObject {
  id: string;
  name: string;
  kind: "star" | "body";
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
  projection?: ProjectionMode;
  displayCalibration?: DisplayCalibration;
  exactRadiusDegrees?: number;
  zoomed?: boolean;
  timeScale: number;
  siderealHours: number;
  moonPhase: string;
  eclipseVisibility: number;
}
export interface StellariumSceneApi {
  inspectAtmosphere(): AtmosphereDiagnostics & { lighting: { source: string; aod550: number; display: DisplayProfile } };
  setDate(date: Date): void;
  setTimeScale(rate: number): void;
  setLocation(location: ObserverLocation): void;
  setWeather(weather: WeatherSample | null): void;
  setDisplayProfile(profile: DisplayProfile): void;
  setLayers(layers: Partial<SceneLayers>): void;
  setOptics(mode: OpticalMode): void;
  setExposure(ev: number): void;
  setLimitingMagnitude(magnitude: number): void;
  selectObject(id: string | null): void;
  focusObject(id: string): void;
  setFov(degrees: number): void;
  setView(azimuth: number, altitude: number, fov: number): void;
  resetHumanView(): void;
  setProjection(mode: ProjectionMode): void;
  setDisplayCalibration(calibration: DisplayCalibration): void;
  projectSkyDirection(azimuth: number, altitude: number): { x: number; y: number; visible: boolean };
  screenSkyDirection(x: number, y: number): { azimuth: number; altitude: number };
  setLocale(locale: Locale): void;
  dispose(): void;
}
export interface SceneOptions {
  locale?: Locale;
  initialDate?: Date;
  location?: ObserverLocation;
  onSnapshot?(snapshot: SceneSnapshot): void;
  onSelect?(id: string): void;
  onError?(message: string): void;
  onFirstFrame?(): void;
}

export function createStellariumScene(
  canvas: HTMLCanvasElement,
  options: SceneOptions = {},
): StellariumSceneApi {
  const clock = new SimulationClock(options.initialDate ?? new Date());
  let locale = options.locale ?? "en";
  let location = validateLocation(options.location ?? LOCATIONS[0]!);
  let weather: WeatherSample | null = null;
  let opticalAtmosphere = createOpticalAtmosphere(null, location.elevation);
  let displayProfile = { ...DEFAULT_DISPLAY_PROFILE };
  const lightingUniforms = createLightingUniforms();
  let layers: SceneLayers = {
    atmosphere: true,
    constellations: true,
    grid: false,
    landscape: true,
    labels: true,
    milkyWay: true,
  };
  let opticalMode: OpticalMode = "eye";
  let exposureBias = 0;
  let limitingMagnitude = 6.5;
  let selectedId: string | null = null;
  let tracking = false;
  let disposed = false;
  let stale = true;
  const sampleObservation = createObservationSampler();
  let frameData: ObservationFrame = sampleObservation(
    clock.date,
    location,
    layers.atmosphere,
  );
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: "high-performance",
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  const gl=renderer.getContext();
  const displayBits = Math.max(1, Math.min(
    gl.getParameter(gl.RED_BITS), gl.getParameter(gl.GREEN_BITS), gl.getParameter(gl.BLUE_BITS),
  ));
  const pointRange=gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
  const maxPointSize=pointRange[1]??32;
  // Radiance remains float HDR until the single perception/display pass.
  if (!renderer.extensions.has("EXT_color_buffer_float")) {
    renderer.dispose();
    throw new Error(
      "The HDR observation model requires WebGL 2 with floating-point support.",
    );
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
  let automaticHumanFov = true;
  let projectionMode: ProjectionMode = "human-wide";
  let calibration: DisplayCalibration = { ...DEFAULT_CALIBRATION };
  let angularProjection = createAngularProjection(Math.max(1,canvas.clientWidth),Math.max(1,canvas.clientHeight),calibration,projectionMode);
  const projectionUniforms = createProjectionUniforms();
  let humanFov = physicalFov(Math.max(1,canvas.clientHeight));
  const camera = new THREE.PerspectiveCamera(humanFov, 1, 0.03, 12000);
  const controller = new StellariumCameraController(canvas, camera, {
    azimuth: 180 * DEG,
    altitude: 32 * DEG,
    fov: humanFov,
  });
  controller.onManualMove = () => {
    tracking = false;
  };
  controller.onZoom = () => { automaticHumanFov = false; };
  const atmosphere = createAtmosphere();
  bindLighting(atmosphere.material, lightingUniforms);
  const skyMeter = createSkyMeter(atmosphere.material.uniforms);
  const catalog = createPointSources(clock.date);
  const eqGroup = new THREE.Group();
  eqGroup.matrixAutoUpdate = false;
  eqGroup.add(catalog.points);
  const lineGroup = new THREE.Group();
  lineGroup.matrixAutoUpdate = false;
  const bodyMeshes = frameData.radiators.map(createAnalyticBody);
  for (const body of bodyMeshes) body.disk.material.uniforms["skyRadiance"]!.value = skyTarget.texture;
  const pointMaterials = [
    catalog.material,
    ...bodyMeshes.map((body) => body.point.material),
  ];
  for (const material of pointMaterials) bindLighting(material, lightingUniforms);
  for (const body of bodyMeshes) bindLighting(body.disk.material, lightingUniforms);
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
  let starLabelDirections: { x: number; y: number; z: number }[] = [];
  let starLabelTangents: THREE.Vector3[] = [];
  const namedStars = stars.filter(
    (star) => star.magnitude < 2 && !star.name.startsWith("HIP"),
  );
  let selectionMarker: THREE.Mesh | null = null;
  scene.add(
    eqGroup,
    ...bodyMeshes.map((b) => b.group),
  );
  atmosphereScene.add(atmosphere.mesh);
  const display = createDisplayPass();
  bindAngularTree(scene, projectionUniforms);
  bindAngularTree(atmosphereScene, projectionUniforms);
  bindAngularMaterial(display.material, projectionUniforms);
  for(const material of pointMaterials) material.uniforms["maxPointSize"]!.value=maxPointSize;
  display.material.uniforms["quantizationSteps"]!.value = 2 ** displayBits - 1;
  display.material.uniforms["radiance"]!.value = target.texture;
  let psf: THREE.DataTexture | null = createDefaultPsfTexture();
  for (const material of pointMaterials) {
    material.uniforms["psf"]!.value = psf;
    material.uniforms["psfSize"]!.value = psf.image.width;
  }
  let width = 1,
    height = 1;
  const drawingBufferSize = new THREE.Vector2();
  let psfFov = 0;
  let animationFrame = 0;
  let secondaryFrame = 0;
  let psfFrame = 0;
  let secondaryReady = false;
  let psfReady = false;
  let labelScaleFov = -1;
  let labelScaleHeight = -1;
  let lastNow = performance.now();
  let lastSnapshot = 0,
    lastStarEpoch = clock.date.getTime();
  let pointerStart: { x: number; y: number } | null = null;
  const labelOffset = new THREE.Vector3();
  const selectedDirection = new THREE.Vector3();
  const radiatorDirection = new THREE.Vector3();
  const meteringWorld = new THREE.Vector3();
  const meteringView = new THREE.Vector3();
  const selectionPosition = new THREE.Vector3();
  let lastConstellationEpoch = clock.date.getTime();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  let resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  resolutionQuery.addEventListener("change", resolutionChanged);
  window.addEventListener("resize", resize);
  canvas.addEventListener("pointerdown", pointerDown);
  canvas.addEventListener("pointerup", pointerUp);
  canvas.addEventListener("webglcontextlost", contextLost);
  document.addEventListener("visibilitychange", visibilityChanged);
  updateEquatorialTransform();
  resize();
  canvas.dataset["sceneReady"] = "false";
  canvas.dataset["layersReady"] = "false";
  canvas.dataset["psfReady"] = "false";
  animationFrame = requestAnimationFrame(frame);
  publish();

  function resolutionChanged() {
    resolutionQuery.removeEventListener("change", resolutionChanged);
    resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    resolutionQuery.addEventListener("change", resolutionChanged);
    resize();
  }
  function resize() {
    if(disposed)return;
    width = Math.max(1, Math.floor(canvas.clientWidth));
    height = Math.max(1, Math.floor(canvas.clientHeight));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(drawingBufferSize);
    target.setSize(drawingBufferSize.x, drawingBufferSize.y);
    skyTarget.setSize(target.width, target.height);
    for (const body of bodyMeshes) {
      body.disk.material.uniforms["viewportSize"]!.value.set(target.width, target.height);
    }
    camera.aspect = width / height;
    if (automaticHumanFov && Math.abs(controller.getTargetFov() - humanFov) < 1e-6) {
      humanFov = physicalFov(height);
      controller.setFov(humanFov, true);
    } else automaticHumanFov = false;
    camera.updateProjectionMatrix();
    syncProjection();
    refreshPsf();
  }
  function physicalFov(cssHeight: number) {
    return humanVerticalFov(cssHeight,calibration.pixelsPerMm,calibration.eyeDistanceMm);
  }
  function syncProjection() {
    angularProjection = createAngularProjection(width,height,calibration,projectionMode);
    if(!automaticHumanFov) {
      angularProjection = { ...angularProjection, mode: "true-scale", eyeX: 0, eyeY: 0,
        distance: angularProjection.halfHeight/Math.tan(camera.fov*DEG/2) };
    }
    camera.updateMatrixWorld();
    updateProjectionUniforms(projectionUniforms,angularProjection,camera,target.width,target.height);
  }
  function screenPosition(world: THREE.Vector3) {
    return projectDirection(world.clone().applyMatrix3(projectionUniforms.skyViewRotation.value),angularProjection);
  }
  function refreshPsf() {
    if (!psfReady) return;
    const samplingFov = 2*Math.atan(angularProjection.halfHeight/angularProjection.distance)*RAD;
    const next = createPsfTexture(opticalMode, samplingFov, target.height,maxPointSize);
    const previous = psf;
    psf = next;
    psfFov = camera.fov;
    for (const material of pointMaterials) {
      material.uniforms["psf"]!.value = psf;
      material.uniforms["psfSize"]!.value = next.image.width;
      material.uniforms["psfFwhm"]!.value = next.userData["fwhmPixels"] ?? 1;
    }
    previous?.dispose();
  }

  function ensureGalaxy() {
    if (!galaxy) {
      galaxy = secondary!.createMilkyWay();
      bindLighting(galaxy.material, lightingUniforms);
      bindAngularTree(galaxy.mesh,projectionUniforms);
      eqGroup.add(galaxy.mesh);
    }
    return galaxy;
  }
  function ensureLandscape() {
    if (!landscape) {
      landscape = secondary!.createLandscape();
      bindLighting(landscape.userData["terrainMaterial"] as THREE.ShaderMaterial, lightingUniforms);
      bindAngularTree(landscape,projectionUniforms);
      scene.add(landscape);
    }
    return landscape;
  }
  function ensureGrid() {
    if (!grid) {
      grid = secondary!.createHorizontalGrid();
      bindAngularTree(grid,projectionUniforms);
      overlay.add(grid);
    }
    return grid;
  }
  function ensureConstellations() {
    if (!constellation) {
      constellation = secondary!.createConstellationLines(clock.date);
      bindAngularTree(constellation.lines,projectionUniforms);
      lastConstellationEpoch = clock.date.getTime();
      lineGroup.add(constellation.lines);
      overlay.add(lineGroup);
    }
    return constellation;
  }
  function updateStarLabelPositions() {
    const date = clock.date;
    updateLightingUniforms(lightingUniforms, opticalAtmosphere, layers.atmosphere, date.getTime());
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
    const starPixelScale =
      (2 * Math.tan((camera.fov * DEG) / 2) * 6000) / height;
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
    const bodyPixelScale =
      (2 * Math.tan((camera.fov * DEG) / 2) * 1000) / height;
    for (const label of bodyLabels)
      label.scale.set(120 * bodyPixelScale, 42 * bodyPixelScale, 1);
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
          color: "rgba(206,216,226,0.8)",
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
          color: "rgba(166,185,206,0.62)",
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
    bindAngularTree(overlay,projectionUniforms);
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
    bindAngularTree(selectionMarker,projectionUniforms);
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
    frameData = sampleObservation(date, location, layers.atmosphere);
    updateEquatorialTransform();
    stale = false;
  }
  function updateEquatorialTransform() {
    eqGroup.matrix.fromArray(frameData.equatorialToLocal).transpose();
    lineGroup.matrix.copy(eqGroup.matrix);
    starLabelGroup.matrix.copy(eqGroup.matrix);
  }
  function frame(now: number) {
    if (disposed) return;
    // Some browser/display transitions update DPR without resize/media events.
    if (renderer.getPixelRatio() !== Math.min(window.devicePixelRatio || 1, 1.75)) resize();
    const dt = Math.max(0, (now - lastNow) / 1000);
    lastNow = now;
    // Hidden pages pause sampling. The first visible frame starts a fresh delta.
    if (!document.hidden) clock.advance(dt);
    const date = clock.date;
    controller.update(Math.min(dt, 0.1));
    syncProjection();
    if (stale || date.getTime() !== frameData.date.getTime()) recalculate(date);
    // The catalog transform follows each frame's UTC date, precession and nutation.
    if (constellation && layers.constellations && Math.abs(date.getTime() - lastConstellationEpoch) > 86400000) {
      const previous = constellation.lines.geometry;
      constellation.lines.geometry = secondary!.createConstellationGeometry(date);
      previous.dispose();
      lastConstellationEpoch = date.getTime();
    }
    if (Math.abs(date.getTime() - lastStarEpoch) > 86400000) {
      const positions = catalog.geometry.getAttribute("position");
      stars.forEach((star, i) => {
        const d = starDirection(star, date);
        positions.setXYZ(i, d.x * 6000, d.y * 6000, d.z * 6000);
      });
      positions.needsUpdate = true;
      lastStarEpoch = date.getTime();
      if (starLabels.length > 0) updateStarLabelPositions();
    }
    starLabelGroup.matrix.copy(eqGroup.matrix);
    if(galaxy) galaxy.material.uniforms["localToEq"]!.value.setFromMatrix4(eqGroup.matrix).transpose();
    updateLabelScales();
    const sun = frameData.radiators[0]!;
    const moon = frameData.radiators[1]!;
    atmosphere.material.uniforms["sunDirection"]!.value.set(
      sun.physicalCenter.x,
      sun.physicalCenter.y,
      sun.physicalCenter.z,
    ).normalize();
    atmosphere.material.uniforms["sunVisibility"]!.value =
      frameData.solarVisibility;
    atmosphere.material.uniforms["moonDirection"]!.value.set(
      moon.direction.x, moon.direction.y, moon.direction.z,
    ).normalize();
    atmosphere.material.uniforms["moonMagnitude"]!.value = moon.geometry.magnitude;
    atmosphere.material.uniforms["moonIrradiance"]!.value = moon.irradiance;
    atmosphere.material.uniforms["moonVisibility"]!.value = moon.visibility;
    atmosphere.material.uniforms["solarIrradiance"]!.value = sun.irradiance;
    atmosphere.material.uniforms["enabled"]!.value = layers.atmosphere ? 1 : 0;
    atmosphere.material.uniforms["calendar"]!.value.set(date.getUTCFullYear(), date.getUTCMonth() + 1);
    atmosphere.material.uniforms["observer"]!.value.set(location.latitude * DEG, location.elevation,
      weather?.temperatureC ?? 15, (weather?.humidity ?? 0.4) * 100);
    eqGroup.visible = true;
    if (galaxy) {
      galaxy.mesh.visible = layers.milkyWay;
      galaxy.material.uniforms["ground"]!.value = layers.landscape ? 1 : 0;
    }
    if (landscape) landscape.visible = layers.landscape;
    if (grid) grid.visible = layers.grid;
    if (constellation) {
      constellation.lines.visible = layers.constellations;
      constellation.ground.value = layers.landscape ? 1 : 0;
      constellation.material.opacity =
        layers.atmosphere && sun.geometry.altitude > 0 ? 0.1 : 0.24;
    }
    if (directionLabels) directionLabels.visible = layers.labels;
    const pixelOmega = Math.pow(
      (2 * angularProjection.halfHeight) / (angularProjection.distance * target.height),
      2,
    );
    for (const material of pointMaterials) {
      material.uniforms["pixelOmega"]!.value = pixelOmega;
      material.uniforms["atmosphere"]!.value = layers.atmosphere ? 1 : 0;
      material.uniforms["ground"]!.value = layers.landscape ? 1 : 0;
      material.uniforms["limitingMagnitude"]!.value = limitingMagnitude;
      material.uniforms["simulationTime"]!.value = now / 1000;
    }
    const selectedRadiator = selectedId
      ? frameData.radiators.find((radiator) => radiator.geometry.id === selectedId)
      : undefined;
    const bodyPixelScale =
      (2 * Math.tan((camera.fov * DEG) / 2) * 1000) / height;
    labelOffset.set(65, 20, 0).applyQuaternion(camera.quaternion).multiplyScalar(bodyPixelScale);
    frameData.radiators.forEach((radiator, i) => {
      const body = bodyMeshes[i]!;
      body.update(radiator, camera, target.height, angularProjection);
      body.group.visible =
        (!layers.landscape || radiator.geometry.altitude > -0.6) &&
        (i < 2 || radiator.geometry.magnitude <= limitingMagnitude);
      const bodyLabel = bodyLabels[i];
      if (bodyLabel) {
        bodyLabel.visible = layers.labels && body.group.visible;
        if (selectedRadiator && selectedRadiator.geometry.id !== radiator.geometry.id) {
          selectedDirection.set(
            selectedRadiator.direction.x,
            selectedRadiator.direction.y,
            selectedRadiator.direction.z,
          );
          radiatorDirection.set(
            radiator.direction.x,
            radiator.direction.y,
            radiator.direction.z,
          );
          if (
            selectedDirection.angleTo(radiatorDirection) <
            camera.fov * DEG * 0.04
          ) bodyLabel.visible = false;
        }
      }
      if (bodyLabel) {
        bodyLabel.position.copy(body.group.position).add(labelOffset);
      }
    });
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
    const selected = getSelected();
    if (tracking && selected)
      controller.lookAtAzAlt(selected.azimuth, selected.altitude);
    if (selectionMarker) selectionMarker.visible = !!selected;
    if (selected && selectionMarker) {
      const az = selected.azimuth * DEG,
        alt = selected.altitude * DEG;
      selectionMarker.position
        .set(
          Math.sin(az) * Math.cos(alt),
          Math.sin(alt),
          -Math.cos(az) * Math.cos(alt),
        )
        .multiplyScalar(950);
      selectionMarker.quaternion.copy(camera.quaternion);
      selectionMarker.scale.setScalar(
        (Math.tan((camera.fov * DEG) / 2) * 950 * 24) / height,
      );
    }
    if (Math.abs(camera.fov - psfFov) > Math.max(0.05, camera.fov * 0.03))
      refreshPsf();
    let exposureLimit = 12000 * 2 ** exposureBias;
    let sourceGazeRadiance = 0;
    for (const source of display.material.uniforms["glareSources"]!.value) source.w = 0;
    // Field metering follows resolved radiance. Incoming flux remains untouched.
    for(const radiator of frameData.radiators) {
      if(radiator.geometry.altitude<0 && layers.landscape) continue;
      meteringWorld.set(radiator.direction.x, radiator.direction.y, radiator.direction.z).multiplyScalar(1000);
      meteringView.copy(meteringWorld).applyMatrix3(projectionUniforms.skyViewRotation.value);
      const projectedSource=screenPosition(meteringWorld);
      if(!projectedSource.visible) continue;
      const trans=layers.atmosphere?directTransmission(opticalAtmosphere,
        [radiator.direction.x,radiator.direction.y,radiator.direction.z],date.getTime()):[1,1,1];
      const throughput=trans[0]!*0.2126+trans[1]!*0.7152+trans[2]!*0.0722;
      const sourceIndex=frameData.radiators.indexOf(radiator);
      if(sourceIndex<2) {
        display.material.uniforms["glareSources"]!.value[sourceIndex].set(
          radiator.direction.x,radiator.direction.y,radiator.direction.z,radiator.irradiance*throughput*radiator.visibility);
        display.material.uniforms["glareSolidAngles"]!.value.setComponent(sourceIndex,Math.PI*radiator.geometry.angularRadius**2);
      }
      const gazeSeparation = Math.atan2(Math.hypot(meteringView.x,meteringView.y),-meteringView.z);
      sourceGazeRadiance += gazeWeightedRadiance(radiator.irradiance*throughput*radiator.visibility,gazeSeparation);
      const jacobian=projectionJacobian(meteringView,angularProjection);
      const projectedAreaScale=Math.abs(jacobian[0]*jacobian[3]-jacobian[1]*jacobian[2]);
      const fraction=radiator.geometry.angularRadius*Math.sqrt(projectedAreaScale*camera.aspect)/2;
      const weight=THREE.MathUtils.smoothstep(fraction,0.01,0.09);
      if(weight<=0)continue;
      const meanRadiance=radiator.irradiance*throughput*radiator.visibility/(Math.PI*radiator.geometry.angularRadius**2);
      if(meanRadiance<1e-9)continue;
      const surfaceExposure=0.3/meanRadiance*2**exposureBias;
      exposureLimit=Math.min(exposureLimit,1/((1-weight)/exposureLimit+weight/surfaceExposure));
    }
    renderer.setRenderTarget(skyTarget);
    renderer.clear();
    renderer.render(atmosphereScene, camera);
    const exposureState = skyMeter.update(renderer, skyTarget.texture, dt, exposureBias, exposureLimit, sourceGazeRadiance, opticalMode === "eye");
    display.material.uniforms["exposureState"]!.value = exposureState;
    display.material.uniforms["eyeVision"]!.value = opticalMode === "eye" ? 1 : 0;
    if (landscape) {
      const material = landscape.userData["terrainMaterial"] as THREE.ShaderMaterial;
      material.uniforms["skyMeter"]!.value = exposureState;
      material.uniforms["groundSun"]!.value.set(sun.direction.x, sun.direction.y, sun.direction.z, sun.irradiance * sun.visibility);
      material.uniforms["groundMoon"]!.value.set(moon.direction.x, moon.direction.y, moon.direction.z, moon.irradiance * moon.visibility);
    }
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(display.scene, display.camera);
    renderer.clearDepth();
    renderer.render(overlay, camera);
    if (!secondaryFrame) {
      canvas.dataset["sceneReady"] = "true";
      // Schedule from the rendered frame so the browser can paint the core first.
      secondaryFrame = requestAnimationFrame(() => {
        if (disposed) return;
        void import("./scene/secondaryLayers").then((module) => {
          if (disposed) return;
          secondary = module;
          secondaryReady = true;
          syncSecondaryLayers();
          canvas.dataset["layersReady"] = "true";
        }).catch((error: unknown) => {
          if (!disposed) options.onError?.(
            error instanceof Error ? error.message : "Could not load additional sky layers.",
          );
        });
        options.onFirstFrame?.();
        psfFrame = requestAnimationFrame(() => {
          if (disposed) return;
          psfReady = true;
          refreshPsf();
          canvas.dataset["psfReady"] = "true";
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
    const body = frameData.radiators.find(
      (r) => r.geometry.id === selectedId,
    )?.geometry;
    if (body) return { ...body, id: body.id, kind: "body" };
    const star = starByHip.get(Number(selectedId.replace("star:", "")));
    if (!star) return null;
    const d = starDirection(star, clock.date);
    const p = selectionPosition.set(d.x, d.y, d.z).applyMatrix4(eqGroup.matrix);
    return {
      id: selectedId,
      name: star.name,
      kind: "star",
      magnitude: star.magnitude,
      ra: star.ra,
      dec: star.dec,
      azimuth: (((Math.atan2(p.x, -p.z) * RAD) % 360) + 360) % 360,
      altitude: apparentAltitude(Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)) * RAD),
    };
  }
  function apparentAltitude(altitude:number) {
    return altitude+(layers.atmosphere?Refraction("normal",altitude):0);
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
      projection: projectionMode,
      displayCalibration: { ...calibration },
      exactRadiusDegrees: angularProjection.exactRadius*RAD,
      zoomed: !automaticHumanFov,
      timeScale: clock.speed,
      siderealHours: localSiderealHours(clock.date, location),
      moonPhase: moonPhaseName(clock.date),
      eclipseVisibility: frameData.solarVisibility,
    });
  }
  function pointerDown(event: PointerEvent) {
    if (event.button === 0)
      pointerStart = { x: event.clientX, y: event.clientY };
  }
  function pointerUp(event: PointerEvent) {
    if (
      !pointerStart ||
      Math.hypot(
        pointerStart.x - event.clientX,
        pointerStart.y - event.clientY,
      ) > 5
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
      const projected = screenPosition(p);
      if (!projected.visible) return;
      const distance = Math.hypot(
        (projected.x - x) * camera.aspect,
        projected.y - y,
      );
      if (distance < closest) {
        closest = distance;
        id = candidateId;
      }
    };
    frameData.radiators.forEach((r) =>
      consider(
        r.geometry.id,
        new THREE.Vector3(
          r.direction.x,
          r.direction.y,
          r.direction.z,
        ).multiplyScalar(1000),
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
      selectedId = id;
      options.onSelect?.(id);
      publish();
    }
  }
  function contextLost(event: Event) {
    event.preventDefault();
    options.onError?.(
      "WebGL context lost. Reload the page to restore your observation.",
    );
  }
  function visibilityChanged() {
    lastNow = performance.now();
  }
  return {
    inspectAtmosphere: () => ({ ...skyMeter.inspect(renderer), lighting: {
      source: opticalAtmosphere.source, aod550: opticalAtmosphere.profile.aerosolOpticalDepth550, display: { ...displayProfile },
    } }),
    setDate(date) {
      clock.setDate(date);
      stale = true;
      recalculate();
      publish();
    },
    setTimeScale(rate) {
      clock.setSpeed(rate);
      publish();
    },
    setLocation(value) {
      const next = validateLocation(value);
      if (location.latitude !== next.latitude || location.longitude !== next.longitude || location.elevation !== next.elevation) {
        weather = null;
        opticalAtmosphere = createOpticalAtmosphere(null, next.elevation);
        atmosphere.material.uniforms["weatherExtinction"]!.value = -1;
        atmosphere.material.uniforms["weatherActive"]!.value = 0;
        atmosphere.material.uniforms["turbidity"]!.value = 2;
      }
      location = next;
      stale = true;
      recalculate();
      publish();
    },
    setWeather(value) {
      weather = value;
      atmosphere.material.uniforms["weatherActive"]!.value = value ? 1 : 0;
      opticalAtmosphere = createOpticalAtmosphere(value, location.elevation);
      const p = opticalAtmosphere.profile;
      atmosphere.material.uniforms["weatherExtinction"]!.value = (p.rayleighOpticalDepth550*p.pressureRatio+p.aerosolOpticalDepth550+p.greyOpticalDepth)*2.5/Math.LN10;
      atmosphere.material.uniforms["turbidity"]!.value = Math.min(10, 2+p.aerosolOpticalDepth550*8);
    },
    setDisplayProfile(profile) {
      if (!validDisplayProfile(profile)) return;
      displayProfile = { ...profile };
      display.material.uniforms["displayLuminance"]!.value.set(profile.peakLuminance, profile.blackLuminance, profile.ambientLuminance);
      display.material.uniforms["displayGlare"]!.value = profile.glareCompensation ? 1 : 0;
    },
    setLayers(value) {
      layers = { ...layers, ...value };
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
      if (Number.isFinite(value))
        limitingMagnitude = THREE.MathUtils.clamp(value, 0, 6.5);
    },
    selectObject(id) {
      selectedId = id;
      ensureSelectionMarker();
      tracking = false;
      publish();
    },
    focusObject(id) {
      selectedId = id;
      ensureSelectionMarker();
      tracking = true;
      const selected = getSelected();
      if (selected) controller.lookAtAzAlt(selected.azimuth, selected.altitude);
      publish();
    },
    setFov(value) {
      automaticHumanFov = false;
      controller.setFov(value);
    },
    resetHumanView() {
      automaticHumanFov = true;
      projectionMode = "human-wide";
      humanFov = physicalFov(height);
      controller.setFov(humanFov, true);
      syncProjection();
      publish();
    },
    setProjection(mode) {
      if(!["human-wide","true-scale","survey"].includes(mode)) throw new RangeError("Invalid projection mode.");
      projectionMode=mode;
      automaticHumanFov=true;
      humanFov=physicalFov(height);
      controller.setFov(humanFov,true);
      syncProjection();
      refreshPsf();
      publish();
    },
    setDisplayCalibration(value) {
      if(!validCalibration(value)) throw new RangeError("Invalid display calibration.");
      calibration={...value};
      if(automaticHumanFov) {
        humanFov=physicalFov(height);
        controller.setFov(humanFov,true);
      }
      syncProjection();
      refreshPsf();
      publish();
    },
    projectSkyDirection(azimuth,altitude) {
      const a=azimuth*DEG,h=altitude*DEG;
      return screenPosition(new THREE.Vector3(Math.sin(a)*Math.cos(h),Math.sin(h),-Math.cos(a)*Math.cos(h)));
    },
    screenSkyDirection(x,y) {
      const ray=unprojectDirection(x,y,angularProjection);
      const world=new THREE.Vector3(ray.x,ray.y,ray.z).applyMatrix3(projectionUniforms.skyWorldRotation.value);
      return { azimuth: ((Math.atan2(world.x,-world.z)*RAD)%360+360)%360,altitude:Math.asin(THREE.MathUtils.clamp(world.y,-1,1))*RAD };
    },
    setView(azimuth, altitude, fov) {
      automaticHumanFov = false;
      if (![azimuth, altitude, fov].every(Number.isFinite)) {
        throw new RangeError("Camera direction and FOV must be finite numbers.");
      }
      tracking = false;
      controller.lookAtAzAlt(azimuth, altitude, true);
      controller.setFov(fov, true);
      syncProjection();
      refreshPsf();
      publish();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.dataset["sceneReady"] = "false";
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(secondaryFrame);
      cancelAnimationFrame(psfFrame);
      resizeObserver.disconnect();
      resolutionQuery.removeEventListener("change", resolutionChanged);
      window.removeEventListener("resize", resize);
      controller.dispose();
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointerup", pointerUp);
      canvas.removeEventListener("webglcontextlost", contextLost);
      document.removeEventListener("visibilitychange", visibilityChanged);
      disposeObjectTree(scene);
      disposeObjectTree(atmosphereScene);
      disposeObjectTree(overlay);
      disposeObjectTree(display.scene);
      psf?.dispose();
      target.dispose();
      skyTarget.dispose();
      skyMeter.dispose();
      renderer.dispose();
    },
  };
}
