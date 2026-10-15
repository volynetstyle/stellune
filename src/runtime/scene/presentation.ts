import * as THREE from 'three';
import { pixelsPerRadian, planeScale } from '../../rendering/camera/projection.ts';
import { DEG } from '../../core/math/math.ts';
import type { ObservationFrame, ObservedRadiator } from '../../observation/pipeline/model.ts';
import type { AnalyticBody } from '../../rendering/planetary/types.ts';
import type { OpticalMode } from '../../science/optics/psf.ts';
import type { SceneLayers } from '../api.ts';
import type { createSecondaryScene } from './secondaryScene.ts';

interface PresentationContext {
  camera: THREE.PerspectiveCamera;
  target: THREE.WebGLRenderTarget;
  eqGroup: THREE.Group;
  bodyMeshes: AnalyticBody[];
  pointMaterials: THREE.ShaderMaterial[];
  visuals: ReturnType<typeof createSecondaryScene>;
  readonly frame: ObservationFrame;
  readonly layers: SceneLayers;
  readonly selectedId: string | null;
  readonly height: number;
  readonly opticalMode: OpticalMode;
  readonly limitingMagnitude: number;
  updatePrecision(demand: boolean): void;
}

export function createPresentation(context: PresentationContext) {
  const { camera, target, eqGroup, bodyMeshes, pointMaterials, visuals, updatePrecision } = context;
  const selectedDirection = new THREE.Vector3();
  const radiatorDirection = new THREE.Vector3();
  function updateSceneState(now: number) {
    const frameData = context.frame,
      layers = context.layers;
    visuals.updateLabelScales();
    const sun = frameData.radiators[0]!;
    eqGroup.visible = true;
    if (visuals.galaxy) {
      visuals.galaxy.mesh.visible = layers.milkyWay;
      visuals.galaxy.material.uniforms['ground']!.value = layers.landscape ? 1 : 0;
    }
    if (visuals.landscape) visuals.landscape.visible = layers.landscape;
    if (visuals.grid) visuals.grid.visible = layers.grid;
    if (visuals.constellation) {
      visuals.constellation.lines.visible = layers.constellations;
      visuals.constellation.ground.value = layers.landscape ? 1 : 0;
      visuals.constellation.material.opacity =
        layers.atmosphere && sun.geometry.altitude > 0 ? 0.1 : 0.24;
    }
    if (visuals.directionLabels) visuals.directionLabels.visible = layers.labels;
    const pixelOmega = Math.pow((2 * planeScale(camera)) / target.height, 2);
    for (const material of pointMaterials) {
      material.uniforms['pixelOmega']!.value = pixelOmega;
      material.uniforms['atmosphere']!.value = layers.atmosphere ? 1 : 0;
      material.uniforms['ground']!.value = layers.landscape ? 1 : 0;
      material.uniforms['limitingMagnitude']!.value = context.limitingMagnitude;
      material.uniforms['simulationTime']!.value = now / 1000;
      material.uniforms['eyeVisibility']!.value = context.opticalMode === 'eye' ? 1 : 0;
      material.uniforms['refractionScale']!.value = frameData.refractionScale;
    }
  }
  function updateBodies(
    selectedRadiator: ObservationFrame['radiators'][number] | undefined,
    sunAltitude: number,
  ) {
    const frameData = context.frame,
      layers = context.layers;
    const bodyLabels = visuals.bodyLabels,
      starLabels = visuals.starLabels;
    const starLabelDirections = visuals.starLabelDirections;
    if (selectedRadiator) {
      selectedDirection.set(
        selectedRadiator.direction.x,
        selectedRadiator.direction.y,
        selectedRadiator.direction.z,
      );
    }
    for (let i = 0; i < frameData.radiators.length; i++) {
      const radiator = frameData.radiators[i]!;
      const body = bodyMeshes[i]!;
      body.group.visible =
        (!layers.landscape || radiator.geometry.altitude > -0.6) &&
        (i < 2 ||
          radiator.geometry.id === context.selectedId ||
          radiator.geometry.magnitude <= context.limitingMagnitude);
      body.update(radiator, camera, target.height, layers.atmosphere);
      const bodyLabel = bodyLabels[i];
      if (bodyLabel) {
        bodyLabel.visible = layers.labels && body.group.visible;
        if (selectedRadiator && selectedRadiator.geometry.id !== radiator.geometry.id) {
          radiatorDirection.set(radiator.direction.x, radiator.direction.y, radiator.direction.z);
          if (selectedDirection.angleTo(radiatorDirection) < camera.fov * DEG * 0.04)
            bodyLabel.visible = false;
        }
      }
      if (bodyLabel) {
        const radiusPixels = body.disk.visible
          ? radiator.geometry.angularRadius *
            pixelsPerRadian(camera, context.height, body.group.position)
          : 0;
        bodyLabel.position.copy(body.group.position);
        (bodyLabel.userData['screenOffset'] as THREE.Vector2).set(
          camera.aspect < 1 ? 0 : 65 + radiusPixels,
          camera.aspect < 1 ? 40 + radiusPixels : 20,
        );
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
      starLabels[i]!.userData['refractionScale'] = layers.atmosphere
        ? frameData.refractionScale
        : 0;
      starLabels[i]!.visible =
        layers.labels &&
        (!layers.landscape || worldY > 0) &&
        (!layers.atmosphere || sunAltitude < -6);
    }
  }

  return {
    update(now: number, selected: ObservedRadiator | undefined) {
      updateSceneState(now);
      updateBodies(selected, context.frame.radiators[0]!.geometry.altitude);
    },
  };
}
