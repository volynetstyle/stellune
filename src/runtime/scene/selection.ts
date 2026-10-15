import * as THREE from 'three';
import {
  planeScale,
  projectDirection,
  projectionKind,
  refractDirection,
  unprojectDirection,
  viewerDistance,
} from '../../rendering/camera/projection.ts';
import { horizonAltitude } from '../../projection/horizon.ts';
import { objectFov } from '../../projection/framing.ts';
import { stars, starByHip, type CatalogStar } from '../../data/catalogs/stars.ts';
import { starDirection } from '../../science/astronomy/stars.ts';
import { DEG, RAD } from '../../core/math/math.ts';
import type { StellariumCameraController } from '../../rendering/camera/controller.ts';
import type { ObservationFrame } from '../../observation/pipeline/model.ts';
import type { SceneLayers, SelectedObject } from '../api.ts';
import type { createSecondaryScene } from './secondaryScene.ts';

const STAR_EPOCH_MS = Date.UTC(2000, 0, 1, 12);
const JULIAN_YEAR_MS = 365.25 * 86_400_000;
const pickableStars = stars.filter((star) => star.magnitude < 4.5);
interface SelectionContext {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  controller: StellariumCameraController;
  eqGroup: THREE.Group;
  visuals: ReturnType<typeof createSecondaryScene>;
  readonly frame: ObservationFrame;
  readonly date: Date;
  readonly layers: SceneLayers;
  readonly height: number;
}
export function createSelection(context: SelectionContext) {
  const { canvas, camera, controller, eqGroup } = context;
  let selectedId: string | null = null;
  let selectedStar: CatalogStar | undefined;
  let tracking = false,
    trackingCentered = false;
  let selectedAzimuth = 0,
    selectedAltitude = 0;
  const selectionPosition = new THREE.Vector3();
  const refractionPosition = new THREE.Vector3();
  const pickRay = new THREE.Vector3();
  const pickPosition = new THREE.Vector3();
  const pickProjected = new THREE.Vector3();
  function findRadiator(id: string | null) {
    return id ? context.frame.radiators.find((radiator) => radiator.geometry.id === id) : undefined;
  }
  function setSelectedId(id: string | null) {
    selectedId = id;
    selectedStar = id?.startsWith('star:') ? starByHip.get(Number(id.slice(5))) : undefined;
  }
  function updateSelection(
    date: Date,
    selectedRadiator: ObservationFrame['radiators'][number] | undefined,
  ) {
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
    if (context.visuals.selectionMarker)
      context.visuals.selectionMarker.visible =
        hasSelection &&
        (!selectedRadiator ||
          (Math.tan(selectedRadiator.geometry.angularRadius) * context.height) /
            (2 * planeScale(camera)) <
            24);
    if (hasSelection && context.visuals.selectionMarker) {
      const az = selectedAzimuth * DEG,
        alt = selectedAltitude * DEG;
      context.visuals.selectionMarker.position
        .set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt))
        .multiplyScalar(950);
      context.visuals.selectionMarker.quaternion.copy(camera.quaternion);
      context.visuals.selectionMarker.scale.setScalar(
        (planeScale(camera) * 950 * 24) / context.height,
      );
    }
  }
  function getSelected(): SelectedObject | null {
    if (!selectedId) return null;
    const body = findRadiator(selectedId)?.geometry;
    if (body) return { ...body, id: body.id, kind: 'body' };
    const star = selectedStar;
    if (!star) return null;
    const d = starDirection(star, context.date);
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
    return (
      Math.asin(
        refractDirection(
          refractionPosition.set(0, Math.sin(altitude * DEG), -Math.cos(altitude * DEG)),
          context.layers.atmosphere ? context.frame.refractionScale : 0,
          refractionPosition,
        ).y,
      ) * RAD
    );
  }
  function pickObject(clientX: number, clientY: number): string | null {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 2 - 1,
      y = 1 - ((clientY - rect.top) / rect.height) * 2;
    const pickedRay = unprojectDirection(camera, x, y, pickRay);
    const az = Math.atan2(pickedRay.x, -pickedRay.z),
      horizon = horizonAltitude(az);
    if (context.layers.landscape && Math.asin(pickedRay.y) < horizon) return null;
    let closest = 12,
      id: string | null = null;
    const consider = (candidateId: string, p: THREE.Vector3, radius = 0) => {
      if (radius > 0 && pickedRay.angleTo(p) <= radius) {
        closest = 0;
        id = candidateId;
        return;
      }
      const projected = projectDirection(camera, p, pickProjected);
      if (!projected) return;
      const distance = Math.hypot(
        ((projected.x - x) * rect.width) / 2,
        ((projected.y - y) * rect.height) / 2,
      );
      if (distance < closest) {
        closest = distance;
        id = candidateId;
      }
    };
    context.frame.radiators.forEach((r) =>
      consider(
        r.geometry.id,
        pickPosition.set(r.direction.x, r.direction.y, r.direction.z).multiplyScalar(1000),
        r.geometry.angularRadius,
      ),
    );
    for (const star of pickableStars) {
      const d = starDirection(star, context.date);
      const p = pickPosition.set(d.x, d.y, d.z).applyMatrix4(eqGroup.matrix).multiplyScalar(6000);
      if (!context.layers.landscape || p.y > 0)
        consider(
          `star:${star.hip}`,
          refractDirection(p, context.layers.atmosphere ? context.frame.refractionScale : 0, p),
        );
    }
    for (const labels of [context.visuals.bodyLabels, context.visuals.starLabels])
      for (const label of labels) {
        if (!label.visible || !label.userData['objectId']) continue;
        const world = label.getWorldPosition(pickPosition);
        refractDirection(world, label.userData['refractionScale'] ?? 0, world);
        const projected = projectDirection(camera, world, pickProjected);
        if (!projected) continue;
        const size = label.userData['screenSize'] as THREE.Vector2,
          offset = label.userData['screenOffset'] as THREE.Vector2 | undefined;
        const lx = ((projected.x - x) * rect.width) / 2 + (offset?.x ?? 0),
          ly = ((projected.y - y) * rect.height) / 2 + (offset?.y ?? 0);
        if (size && Math.abs(lx) < size.x / 2 && Math.abs(ly) < size.y / 2 && closest > 0) {
          id = label.userData['objectId'];
          closest = 0;
        }
      }
    return id;
  }

  return {
    get id() {
      return selectedId;
    },
    get tracking() {
      return tracking;
    },
    stopTracking() {
      tracking = false;
    },
    setId: setSelectedId,
    findRadiator,
    getSelected,
    update: updateSelection,
    pick: pickObject,
    focus() {
      tracking = true;
      trackingCentered = false;
      const selected = getSelected();
      if (selected) controller.lookAtAzAlt(selected.azimuth, selected.altitude);
    },
    zoom(id: string) {
      const radiator = findRadiator(id);
      if (!radiator) return false;
      setSelectedId(id);
      context.visuals.ensureSelectionMarker();
      tracking = trackingCentered = true;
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
      controller.setFov(
        objectFov(angularRadius, camera.aspect, projectionKind(camera), viewerDistance(camera)),
      );
      return true;
    },
  };
}
