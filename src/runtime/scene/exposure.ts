import * as THREE from 'three';
import {
  projectDirection,
  projectionKind,
  viewerDistance,
} from '../../rendering/camera/projection.ts';
import { DEG } from '../../core/math/math.ts';
import type { ObservationFrame } from '../../observation/pipeline/model.ts';
import type { SceneLayers } from '../api.ts';
import type { createSourceTransmission } from '../simulation/sourceTransmission.ts';

interface ExposureContext {
  camera: THREE.PerspectiveCamera;
  transmission: ReturnType<typeof createSourceTransmission>;
  readonly frame: ObservationFrame;
  readonly layers: SceneLayers;
  readonly landscape: THREE.Object3D | null;
  readonly exposureBias: number;
}

export function createExposure(context: ExposureContext) {
  const { camera, transmission } = context;
  const meteringWorld = new THREE.Vector3();
  const meteringProjected = new THREE.Vector3();
  const preparedFrame = { dt: 0, desiredExposure: 0, sourceGazeRadiance: 0 };
  let previousFrame: ObservationFrame | undefined;
  let previousTransmission = -1,
    terrainTransmission = -1;
  let evaluations = 0;
  let previousAtmosphere = false,
    previousGround = false,
    previousBias = NaN;
  let previousFov = NaN,
    previousAspect = NaN,
    previousViewer = NaN;
  let previousProjection = projectionKind(camera);
  const previousView = new THREE.Matrix4();
  let terrainFrame: ObservationFrame | undefined;
  let terrainAtmosphere = false;
  const terrainIrradiance = new THREE.Vector3();
  function updateExposure(dt: number) {
    preparedFrame.dt = dt;
    if (
      previousFrame === context.frame &&
      previousTransmission === transmission.revision &&
      previousAtmosphere === context.layers.atmosphere &&
      previousGround === context.layers.landscape &&
      previousBias === context.exposureBias &&
      previousFov === camera.fov &&
      previousAspect === camera.aspect &&
      previousViewer === viewerDistance(camera) &&
      previousProjection === projectionKind(camera) &&
      previousView.equals(camera.matrixWorldInverse)
    )
      return;
    previousFrame = context.frame;
    previousTransmission = transmission.revision;
    evaluations++;
    previousAtmosphere = context.layers.atmosphere;
    previousGround = context.layers.landscape;
    previousBias = context.exposureBias;
    previousFov = camera.fov;
    previousAspect = camera.aspect;
    previousViewer = viewerDistance(camera);
    previousProjection = projectionKind(camera);
    previousView.copy(camera.matrixWorldInverse);
    let desiredExposure = 12000 * 2 ** context.exposureBias;
    let sourceGazeRadiance = 0;
    // Field metering follows resolved radiance. Incoming flux remains untouched.
    for (let i = 0; i < context.frame.radiators.length; i++) {
      const radiator = context.frame.radiators[i]!;
      if (radiator.geometry.altitude < 0 && context.layers.landscape) continue;
      meteringWorld
        .set(radiator.direction.x, radiator.direction.y, radiator.direction.z)
        .multiplyScalar(1000);
      if (!projectDirection(camera, meteringWorld, meteringProjected)) continue;
      if (Math.abs(meteringProjected.x) > 1.2 || Math.abs(meteringProjected.y) > 1.2) continue;
      const fraction = radiator.geometry.angularRadius / (camera.fov * DEG);
      const weight = THREE.MathUtils.smoothstep(fraction, 0.01, 0.09);
      if (weight <= 0) continue;
      let transR = 1,
        transG = 1,
        transB = 1;
      if (context.layers.atmosphere) {
        const offset = transmission.sample(radiator, i);
        transR = transmission.values[offset]!;
        transG = transmission.values[offset + 1]!;
        transB = transmission.values[offset + 2]!;
      }
      const throughput = transR * 0.2126 + transG * 0.7152 + transB * 0.0722;
      const meanRadiance =
        (radiator.irradiance * throughput * radiator.visibility) /
        (Math.PI * radiator.geometry.angularRadius ** 2);
      if (meanRadiance < 1e-9) continue;
      sourceGazeRadiance += meanRadiance * weight;
      const surfaceExposure = (0.3 / meanRadiance) * 2 ** context.exposureBias;
      desiredExposure = Math.min(
        desiredExposure,
        1 / ((1 - weight) / desiredExposure + weight / surfaceExposure),
      );
    }
    preparedFrame.desiredExposure = desiredExposure;
    preparedFrame.sourceGazeRadiance = sourceGazeRadiance;
  }
  function updateTerrainLighting(meterTexture: THREE.Texture) {
    if (!context.landscape) return;
    const terrain = context.landscape.userData['terrainMaterial'] as THREE.ShaderMaterial;
    terrain.uniforms['skyMeter']!.value = meterTexture;
    const direct = terrain.uniforms['directIrradiance']!.value as THREE.Vector3;
    if (
      terrainFrame === context.frame &&
      terrainAtmosphere === context.layers.atmosphere &&
      terrainTransmission === transmission.revision
    ) {
      direct.copy(terrainIrradiance);
      return;
    }
    terrainFrame = context.frame;
    terrainTransmission = transmission.revision;
    terrainAtmosphere = context.layers.atmosphere;
    direct.set(0, 0, 0);
    for (let i = 0; i < 2; i++) {
      const r = context.frame.radiators[i]!;
      const mu = Math.max(
        0,
        r.physicalCenter.y / Math.hypot(r.physicalCenter.x, r.physicalCenter.y, r.physicalCenter.z),
      );
      if (mu <= 0) continue;
      let transR = 1,
        transG = 1,
        transB = 1;
      if (context.layers.atmosphere) {
        const offset = transmission.sample(r, i);
        transR = transmission.values[offset]!;
        transG = transmission.values[offset + 1]!;
        transB = transmission.values[offset + 2]!;
      }
      const flux = r.irradiance * r.visibility * mu;
      direct.x += flux * transR;
      direct.y += flux * transG;
      direct.z += flux * transB;
    }
    terrainIrradiance.copy(direct);
  }

  return {
    prepared: preparedFrame,
    update: updateExposure,
    updateTerrain: updateTerrainLighting,
    get evaluations() {
      return evaluations;
    },
  };
}
