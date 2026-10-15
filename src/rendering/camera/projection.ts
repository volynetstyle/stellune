import * as THREE from 'three';
import { DEG } from '../../core/math/math.ts';
import { angularPlaneScale, naturalPlaneZoom } from '../../projection/models.ts';
import {
  DEFAULT_VIEWER_DISTANCE,
  naturalLocal,
  naturalToStereo,
  stereoToNatural,
  viewerDistance as cssViewerDistance,
} from '../../projection/natural.ts';
import {
  CERTIFIED_RADIAL,
  warpDisk,
  unwarpDisk,
  warpDeterminant,
} from '../../projection/certificates/certified.ts';
import type { ProjectionKind } from '../../projection/observerCamera.ts';
import library from '../shaders/projection.glsl?raw';

export function projectionKind(camera: THREE.PerspectiveCamera): ProjectionKind {
  const kind = camera.userData['projection'];
  return kind === 'certified' || kind === 'stereographic' || kind === 'natural'
    ? kind
    : 'perspective';
}

/** Eye distance in viewport half-heights, published by the viewport owner. */
export function viewerDistance(camera: THREE.PerspectiveCamera): number {
  const value = camera.userData['viewerDistance'];
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_VIEWER_DISTANCE;
}

/** Record the CSS viewport the camera is displayed in; 'natural' depends on its height. */
export function setCameraViewport(
  camera: THREE.PerspectiveCamera,
  widthCss: number,
  heightCss: number,
) {
  camera.aspect = widthCss / heightCss;
  camera.userData['viewerDistance'] = cssViewerDistance(heightCss);
  camera.updateProjectionMatrix();
}

/** Angular screen-plane half-height; positive also beyond a 180-degree stereo FOV. */
export function planeScale(camera: THREE.PerspectiveCamera) {
  return angularPlaneScale(
    camera.fov * DEG,
    projectionKind(camera),
    camera.aspect,
    viewerDistance(camera),
  );
}

/** Conformal zoom k of the natural projection. */
export function naturalCameraZoom(camera: THREE.PerspectiveCamera) {
  return naturalPlaneZoom(camera.fov * DEG, viewerDistance(camera));
}

const pixelDirection = new THREE.Vector3();

/** Steradians per pixel, evaluated at a world direction in a height-pixel viewport. */
export function pixelSolidAngle(
  camera: THREE.PerspectiveCamera,
  height: number,
  direction: THREE.Vector3,
) {
  const local = pixelDirection.copy(direction).transformDirection(camera.matrixWorldInverse);
  const kind = projectionKind(camera),
    scale = planeScale(camera);
  const base = ((2 * scale) / height) ** 2;
  if (kind === 'perspective') return base * Math.max(0, -local.z) ** 3;
  if (kind === 'natural') {
    const zoom = naturalCameraZoom(camera);
    const { a, b } = naturalLocal(-local.z, zoom);
    return b > 0 ? (base * b ** 3) / (4 * zoom * zoom * a) : 0;
  }
  const omega = base * ((1 - local.z) / 2) ** 2;
  if (kind !== 'certified') return omega;
  const radius = scale * Math.hypot(camera.aspect, 1);
  const denominator = Math.max(1e-7, 1 - local.z);
  return (
    omega /
    warpDeterminant((2 * local.x) / (denominator * radius), (2 * local.y) / (denominator * radius))
  );
}

export function pixelsPerRadian(
  camera: THREE.PerspectiveCamera,
  height: number,
  direction?: THREE.Vector3,
) {
  const center = height / (2 * planeScale(camera));
  const kind = projectionKind(camera);
  if (kind === 'natural') {
    const zoom = naturalCameraZoom(camera);
    if (!direction) return center * zoom;
    const local = pixelDirection.copy(direction).transformDirection(camera.matrixWorldInverse);
    const { a, b } = naturalLocal(-local.z, zoom);
    // Area-equivalent scale, as for 'certified': sqrt(screen area per steradian).
    return b > 0 ? center * zoom * Math.sqrt((4 * a) / (b * b * b)) : Infinity;
  }
  if (!direction) return center * (kind === 'certified' ? 1 + CERTIFIED_RADIAL : 1);
  if (kind === 'perspective') return center;
  const local = pixelDirection.copy(direction).transformDirection(camera.matrixWorldInverse);
  const denominator = Math.max(1e-7, 1 - local.z);
  const radius = planeScale(camera) * Math.hypot(camera.aspect, 1);
  const areaGain =
    kind === 'certified'
      ? Math.sqrt(
          warpDeterminant(
            (2 * local.x) / (denominator * radius),
            (2 * local.y) / (denominator * radius),
          ),
        )
      : 1;
  return (center * 2 * areaGain) / denominator;
}

/** World direction to NDC. Null at a projection singularity or behind a perspective camera. */
export function projectDirection(
  camera: THREE.PerspectiveCamera,
  direction: THREE.Vector3,
  output = new THREE.Vector3(),
) {
  const local = output.copy(direction).transformDirection(camera.matrixWorldInverse);
  const kind = projectionKind(camera);
  const stereo = kind !== 'perspective';
  const denominator = stereo ? 1 - local.z : -local.z;
  if (denominator <= 1e-7) return null;
  const scale = planeScale(camera),
    factor = stereo ? 2 : 1;
  if (kind === 'natural') {
    const p = stereoToNatural(
      (2 * local.x) / denominator,
      (2 * local.y) / denominator,
      naturalCameraZoom(camera),
    );
    if (!p) return null;
    return output.set(p[0] / (camera.aspect * scale), p[1] / scale, 0);
  }
  if (kind === 'certified') {
    const diagonal = Math.hypot(camera.aspect, 1);
    const p = warpDisk(
      (2 * local.x) / (denominator * scale * diagonal),
      (2 * local.y) / (denominator * scale * diagonal),
    );
    return output.set((p[0] * diagonal) / camera.aspect, p[1] * diagonal, 0);
  }
  return output.set(
    (factor * local.x) / (denominator * camera.aspect * scale),
    (factor * local.y) / (denominator * scale),
    0,
  );
}

export function unprojectDirection(
  camera: THREE.PerspectiveCamera,
  x: number,
  y: number,
  output = new THREE.Vector3(),
) {
  let sx = x * camera.aspect * planeScale(camera),
    sy = y * planeScale(camera);
  if (projectionKind(camera) === 'natural')
    [sx, sy] = naturalToStereo(sx, sy, naturalCameraZoom(camera));
  else if (projectionKind(camera) === 'certified') {
    const radius = planeScale(camera) * Math.hypot(camera.aspect, 1);
    const u = unwarpDisk(sx / radius, sy / radius);
    sx = u[0] * radius;
    sy = u[1] * radius;
  }
  if (projectionKind(camera) !== 'perspective') {
    const q = (sx * sx + sy * sy) / 4;
    output.set(sx / (1 + q), sy / (1 + q), (q - 1) / (1 + q));
  } else output.set(sx, sy, -1).normalize();
  return output.transformDirection(camera.matrixWorld);
}

/** The same Bennett observed direction as the point-source vertex shader. */
export function refractDirection(
  direction: THREE.Vector3,
  refractionScale: number,
  output = new THREE.Vector3(),
) {
  output.copy(direction).normalize();
  const altitude = Math.asin(THREE.MathUtils.clamp(output.y, -1, 1)) / DEG;
  if (refractionScale === 0 || altitude <= -1 || altitude >= 89.9) return output;
  const h =
    (altitude +
      (refractionScale * 1.02) / (60 * Math.tan((altitude + 10.3 / (altitude + 5.11)) * DEG))) *
    DEG;
  const az = Math.atan2(output.x, -output.z);
  return output.set(Math.sin(az) * Math.cos(h), Math.sin(h), -Math.cos(az) * Math.cos(h));
}

/** Must match the branches in projection.glsl. */
const PROJECTION_CODES: Record<ProjectionKind, number> = {
  perspective: 0,
  stereographic: 1,
  certified: 2,
  natural: 3,
};

function isShaderMaterial(material: THREE.Material): material is THREE.ShaderMaterial {
  return (material as THREE.ShaderMaterial).isShaderMaterial === true;
}
const materials = new WeakMap<THREE.Material, ReturnType<typeof uniforms>>();
const objects = new WeakSet<THREE.Object3D>();
const lineGeometries = new WeakSet<THREE.BufferGeometry>();
const defaultSpriteSize = new THREE.Vector2(24, 24);
const defaultSpriteOffset = new THREE.Vector2();
function uniforms() {
  return {
    skyProjection: { value: 0 },
    skyPlaneScale: { value: 1 },
    skyAspect: { value: 1 },
    skyViewport: { value: new THREE.Vector2(1, 1) },
    skyCameraRotation: { value: new THREE.Matrix3() },
    skyWorldToObject: { value: new THREE.Matrix3() },
    skySpritePixels: { value: new THREE.Vector2() },
    skySpriteOffset: { value: new THREE.Vector2() },
    skySpriteCenter: { value: new THREE.Vector3() },
    skyPointLimit: { value: 128 },
    skyCapCosine: { value: 0 },
    skyNaturalZoom: { value: 1 },
    skyBodyDirection: { value: new THREE.Vector3(0, 0, -1) },
    skyBodyRight: { value: new THREE.Vector3(1, 0, 0) },
    skyBodyUp: { value: new THREE.Vector3(0, 1, 0) },
  };
}

function injectVertex(source: string, sprite: boolean, billboard: boolean, lines = false) {
  if (sprite) {
    source = source.replace(
      'gl_Position = projectionMatrix * mvPosition;',
      'gl_Position = skyBillboard(vec4(skySpriteCenter, 1.0), position.xy, center);',
    );
  } else if (billboard) {
    source = source.replace(
      '#include <project_vertex>',
      'vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0); gl_Position = skyBillboard(modelViewMatrix[3], position.xy * 0.5, vec2(0.5));',
    );
  } else {
    source = source.replace(
      '#include <project_vertex>',
      'vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0); gl_Position = skyProject(mvPosition);',
    );
    source = source
      .replace(
        'projectionMatrix * viewMatrix * vec4(p, 1.0)',
        'skyProject(viewMatrix * vec4(p, 1.0))',
      )
      .replace(
        'projectionMatrix * modelViewMatrix * vec4(position, 1.0)',
        'skyProject(modelViewMatrix * vec4(position, 1.0))',
      );
  }
  if (lines) {
    source = source.replace(
      'gl_Position = skyProject(mvPosition);',
      'gl_Position = skyProject(mvPosition); if(skySegmentOutside(mvPosition.xyz, (modelViewMatrix * vec4(skyPeerPosition, 1.0)).xyz)) gl_Position.z = 2.0 * gl_Position.w;',
    );
  }
  return (
    '#define SKY_VERTEX 1\n' +
    (lines ? 'attribute vec3 skyPeerPosition;\n' : '') +
    library +
    '\n' +
    source
  );
}

/** Install once per object/material, including layers loaded after startup. */
export function prepareProjection(root: THREE.Object3D) {
  root.traverse((object) => {
    const drawable = object as THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;
    if (
      (drawable as THREE.LineSegments).isLineSegments &&
      'geometry' in drawable &&
      !lineGeometries.has(drawable.geometry)
    ) {
      const geometry = drawable.geometry,
        position = geometry.getAttribute('position');
      const peers = new Float32Array(position.count * 3);
      for (let i = 0; i + 1 < position.count; i += 2) {
        peers.set([position.getX(i + 1), position.getY(i + 1), position.getZ(i + 1)], i * 3);
        peers.set([position.getX(i), position.getY(i), position.getZ(i)], (i + 1) * 3);
      }
      geometry.setAttribute('skyPeerPosition', new THREE.BufferAttribute(peers, 3));
      lineGeometries.add(geometry);
    }
    if (!drawable.material || objects.has(object)) return;
    objects.add(object);
    drawable.frustumCulled = false; // The perspective frustum excludes valid stereo directions.
    const list = Array.isArray(drawable.material) ? drawable.material : [drawable.material];
    for (const material of list) {
      let u = materials.get(material);
      if (!u) {
        u = uniforms();
        materials.set(material, u);
        if (isShaderMaterial(material)) {
          Object.assign(material.uniforms, u);
          material.vertexShader = injectVertex(
            material.vertexShader,
            false,
            !!object.userData['screenBillboard'],
          );
          material.fragmentShader = library + '\n' + material.fragmentShader;
        } else {
          const before = material.onBeforeCompile;
          const previousKey = material.customProgramCacheKey();
          material.onBeforeCompile = (shader, renderer) => {
            before.call(material, shader, renderer);
            Object.assign(shader.uniforms, u);
            shader.vertexShader = injectVertex(
              shader.vertexShader,
              (drawable as THREE.Sprite).isSprite === true,
              !!object.userData['screenBillboard'],
              (drawable as THREE.LineSegments).isLineSegments === true,
            );
          };
          material.customProgramCacheKey = () =>
            previousKey + ':stellune-angular-v1:' + String(!!object.userData['screenBillboard']);
        }
        material.needsUpdate = true;
      }
    }
    const before = object.onBeforeRender;
    const viewport = new THREE.Vector4(),
      size = new THREE.Vector2(),
      spriteWorld = new THREE.Vector3();
    object.onBeforeRender = function (renderer, scene, rawCamera, geometry, material, group) {
      before.call(this, renderer, scene, rawCamera, geometry, material, group);
      if (!(rawCamera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
      const camera = rawCamera as THREE.PerspectiveCamera;
      const u = materials.get(material)!;
      renderer.getCurrentViewport(viewport);
      renderer.getSize(size);
      const kind = projectionKind(camera);
      u.skyProjection.value = PROJECTION_CODES[kind];
      u.skyPlaneScale.value = planeScale(camera);
      u.skyAspect.value = camera.aspect;
      u.skyNaturalZoom.value = kind === 'natural' ? naturalCameraZoom(camera) : 1;
      const radius = u.skyPlaneScale.value * Math.hypot(camera.aspect, 1);
      // Corner of the viewport in the stereographic plane; perspective uses its own plane.
      const corner =
          kind === 'natural'
            ? Math.hypot(...naturalToStereo(radius, 0, u.skyNaturalZoom.value))
            : radius,
        q = (corner * corner) / 4;
      u.skyCapCosine.value =
        kind !== 'perspective' ? (1 - q) / (1 + q) : 1 / Math.sqrt(1 + radius * radius);
      u.skyViewport.value.set(viewport.z, viewport.w);
      u.skyCameraRotation.value.setFromMatrix4(camera.matrixWorld);
      u.skyWorldToObject.value.setFromMatrix4(this.matrixWorld).invert();
      const pixels = this.userData['screenSize'] as THREE.Vector2 | undefined;
      const offset = this.userData['screenOffset'] as THREE.Vector2 | undefined;
      u.skySpritePixels.value
        .copy(pixels ?? defaultSpriteSize)
        .multiplyScalar(viewport.w / Math.max(1, size.y));
      u.skySpriteOffset.value
        .copy(offset ?? defaultSpriteOffset)
        .multiplyScalar(viewport.w / Math.max(1, size.y));
      u.skyPointLimit.value = this.userData['pointLimit'] ?? 128;
      if ((drawable as THREE.Sprite).isSprite === true) {
        this.getWorldPosition(spriteWorld);
        refractDirection(
          spriteWorld,
          this.userData['refractionScale'] ?? 0,
          u.skySpriteCenter.value,
        ).transformDirection(camera.matrixWorldInverse);
      }
      if (isShaderMaterial(material)) material.uniformsNeedUpdate = true;
      if (isShaderMaterial(material) && material.uniforms['bodyDirection']) {
        u.skyBodyDirection.value
          .copy(material.uniforms['bodyDirection']!.value)
          .transformDirection(camera.matrixWorldInverse);
        u.skyBodyRight.value
          .copy(material.uniforms['bodyRight']!.value)
          .transformDirection(camera.matrixWorldInverse);
        u.skyBodyUp.value
          .copy(material.uniforms['bodyUp']!.value)
          .transformDirection(camera.matrixWorldInverse);
      }
    };
  });
}
