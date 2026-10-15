import * as THREE from 'three';
import type * as SecondaryLayers from '../../rendering/secondaryLayers.ts';
import { bindLighting } from '../../rendering/lighting.ts';
import type { createLightingUniforms } from '../../rendering/lighting.ts';
import { disposeObjectTree } from '../../adapters/three/dispose.ts';
import { stars } from '../../data/catalogs/stars.ts';
import { starDirection } from '../../science/astronomy/stars.ts';
import { objectName, type Locale } from '../../data/localization/locale.ts';
import type { ObservationFrame } from '../../observation/pipeline/model.ts';
import type { SceneLayers } from '../api.ts';
import { prepareProjection } from '../../rendering/camera/projection.ts';

const CAMERA_EYE_HEIGHT = 1.62;
const DAY_MS = 86_400_000;
const namedStars = stars.filter((star) => star.magnitude < 2 && !star.name.startsWith('HIP'));
interface SecondaryContext {
  readonly scene: THREE.Scene;
  readonly overlay: THREE.Scene;
  readonly eqGroup: THREE.Group;
  readonly lineGroup: THREE.Group;
  readonly camera: THREE.PerspectiveCamera;
  readonly lighting: ReturnType<typeof createLightingUniforms>;
  readonly frame: ObservationFrame;
  readonly date: Date;
  readonly layers: SceneLayers;
  readonly locale: Locale;
  readonly selectedId: string | null;
  readonly height: number;
}

export function createSecondaryScene(context: SecondaryContext) {
  const { scene, overlay, eqGroup, lineGroup, camera, lighting } = context;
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
  let selectionMarker: THREE.Mesh | null = null;
  let secondaryReady = false;
  let labelScaleFov = -1;
  let labelScaleHeight = -1;
  let lastConstellationEpoch = context.date.getTime();
  function updateStarLabelPositions() {
    const date = context.date;
    for (let i = 0; i < namedStars.length; i++) {
      const direction = starDirection(namedStars[i]!, date);
      starLabelDirections[i] = direction;
    }
    applyStarLabelPositions();
  }
  function applyStarLabelPositions() {
    for (let i = 0; i < starLabels.length; i++) {
      starLabels[i]!.position.copy(starLabelDirections[i]!).multiplyScalar(6000);
      starLabels[i]!.userData['screenSize'] ??= new THREE.Vector2(140, 44);
      (starLabels[i]!.userData['screenSize'] as THREE.Vector2).set(140, 44);
      starLabels[i]!.userData['screenOffset'] ??= new THREE.Vector2(60, 0);
      starLabels[i]!.userData['objectId'] = 'star:' + namedStars[i]!.hip;
    }
  }
  function updateLabelScales() {
    if (labelScaleFov === camera.fov && labelScaleHeight === context.height) return;
    for (let i = 0; i < bodyLabels.length; i++) {
      bodyLabels[i]!.userData['screenSize'] ??= new THREE.Vector2(120, 42);
      (bodyLabels[i]!.userData['screenSize'] as THREE.Vector2).set(120, 42);
      bodyLabels[i]!.userData['screenOffset'] ??= new THREE.Vector2();
      bodyLabels[i]!.userData['objectId'] = context.frame.radiators[i]!.geometry.id;
    }
    if (starLabels.length > 0) applyStarLabelPositions();
    labelScaleFov = camera.fov;
    labelScaleHeight = context.height;
  }
  function ensureLabels() {
    if (!directionLabels) {
      directionLabels = secondary!.createDirectionLabels(context.locale);
      overlay.add(directionLabels);
    }
    if (bodyLabels.length === 0) {
      bodyLabels = context.frame.radiators.map((radiator) =>
        secondary!.createTextSprite(objectName(context.locale, radiator.geometry.name), {
          color: 'rgba(206,216,226,0.8)',
          fontSize: 26,
          width: 180,
          height: 64,
        }),
      );
      overlay.add(...bodyLabels);
      labelScaleFov = -1;
      updateLabelScales();
    }
    if (starLabels.length === 0) {
      starLabels = namedStars.map((star) =>
        secondary!.createTextSprite(objectName(context.locale, star.name), {
          color: 'rgba(166,185,206,0.62)',
          fontSize: 23,
          width: 200,
          height: 64,
        }),
      );
      starLabelGroup.add(...starLabels);
      overlay.add(starLabelGroup);
      updateStarLabelPositions();
    }
  }
  function ensureSelectionMarker() {
    if (!secondaryReady || selectionMarker || !context.selectedId) return;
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
    selectionMarker.userData['screenBillboard'] = true;
    selectionMarker.userData['screenSize'] = new THREE.Vector2(24, 24);
    prepareProjection(selectionMarker);
    overlay.add(selectionMarker);
  }
  function syncSecondaryLayers() {
    if (!secondaryReady) return;
    ensureSelectionMarker();

    if (context.layers.milkyWay && !galaxy) {
      galaxy = secondary!.createMilkyWay();
      bindLighting(galaxy.material, lighting);
      eqGroup.add(galaxy.mesh);
    }
    if (galaxy) galaxy.mesh.visible = context.layers.milkyWay;

    if (context.layers.landscape && !landscape) {
      landscape = secondary!.createLandscape();
      landscape.position.y = -CAMERA_EYE_HEIGHT;
      scene.add(landscape);
    }
    if (landscape) landscape.visible = context.layers.landscape;

    if (context.layers.grid && !grid) {
      grid = secondary!.createHorizontalGrid();
      overlay.add(grid);
    }
    if (grid) grid.visible = context.layers.grid;

    if (context.layers.constellations && !constellation) {
      constellation = secondary!.createConstellationLines(context.date);
      lastConstellationEpoch = context.date.getTime();
      lineGroup.add(constellation.lines);
      overlay.add(lineGroup);
    }
    if (constellation) constellation.lines.visible = context.layers.constellations;

    if (context.layers.labels) ensureLabels();
    if (directionLabels) directionLabels.visible = context.layers.labels;
    starLabelGroup.visible = context.layers.labels;
    if (!context.layers.labels) for (const label of bodyLabels) label.visible = false;
  }
  function updateCatalog(date: Date) {
    // The catalog transform follows each frame's UTC date, precession and nutation.
    if (
      constellation &&
      context.layers.constellations &&
      Math.abs(date.getTime() - lastConstellationEpoch) > DAY_MS
    ) {
      const previous = constellation.lines.geometry;
      constellation.lines.geometry = secondary!.createConstellationGeometry(date);
      prepareProjection(constellation.lines);
      previous.dispose();
      lastConstellationEpoch = date.getTime();
    }
  }
  function setLocale() {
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
    if (secondaryReady && context.layers.labels) ensureLabels();
  }

  return {
    get galaxy() {
      return galaxy;
    },
    get constellation() {
      return constellation;
    },
    get grid() {
      return grid;
    },
    get landscape() {
      return landscape;
    },
    get directionLabels() {
      return directionLabels;
    },
    get bodyLabels() {
      return bodyLabels;
    },
    get starLabels() {
      return starLabels;
    },
    get starLabelDirections() {
      return starLabelDirections;
    },
    get starLabelGroup() {
      return starLabelGroup;
    },
    get selectionMarker() {
      return selectionMarker;
    },
    install(module: typeof SecondaryLayers) {
      secondary = module;
      secondaryReady = true;
      syncSecondaryLayers();
    },
    sync: syncSecondaryLayers,
    updateLabelScales,
    updateStarLabelPositions,
    updateCatalog,
    ensureSelectionMarker,
    setLocale,
    invalidateScale() {
      labelScaleFov = -1;
    },
  };
}
