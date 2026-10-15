import * as THREE from 'three';
import { prepareProjection } from './camera/projection.ts';
import { HORIZON_COEFFICIENTS_DEG, HORIZON_HARMONICS } from '../projection/horizon.ts';
import { starByHip } from '../data/catalogs/stars.ts';
import { starDirection } from '../science/astronomy/stars.ts';
import rawConstellations from '../data/constellations.json';
import { DEG } from '../core/math/math.ts';
import { sphericalToCartesian } from '../adapters/three/coordinates.ts';
import milkyWayVertex from './shaders/milky-way.vert.glsl?raw';
import milkyWayFragment from './shaders/milky-way.frag.glsl?raw';
import constellationVertexHeader from './shaders/constellation-line.vert-header.glsl?raw';
import constellationVertexProject from './shaders/constellation-line.vert-project.glsl?raw';
import constellationFragmentHeader from './shaders/constellation-line.frag-header.glsl?raw';
import constellationFragmentClipping from './shaders/constellation-line.frag-clipping.glsl?raw';
import landscapeVertex from './shaders/landscape.vert.glsl?raw';
import landscapeFragment from './shaders/landscape.frag.glsl?raw';
import { transportShader } from './lighting.ts';
export { createDirectionLabels, createTextSprite } from './text.ts';

/** Illustrative diffuse galactic field in the J2000 frame, separate from stars. */
export function createMilkyWay() {
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: { opacity: { value: 1 }, ground: { value: 1 } },
    vertexShader: milkyWayVertex,
    fragmentShader: transportShader + milkyWayFragment,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.renderOrder = -80;
  prepareProjection(mesh);
  return { mesh, material };
}

export function createConstellationGeometry(date: Date) {
  const positions: number[] = [];
  for (const item of rawConstellations) {
    for (const rawLine of item.lines) {
      const line = rawLine.filter((hip): hip is number => typeof hip === 'number');
      for (let i = 1; i < line.length; i++) {
        const a = starByHip.get(line[i - 1]!);
        const b = starByHip.get(line[i]!);
        if (!a || !b) continue;
        const da = starDirection(a, date);
        const db = starDirection(b, date);
        // Great-circle subdivision, rather than chords across the sky sphere.
        const va = new THREE.Vector3(da.x, da.y, da.z);
        const vb = new THREE.Vector3(db.x, db.y, db.z);
        for (let j = 0; j < 8; j++) {
          for (const t of [j / 8, (j + 1) / 8]) {
            const v = va.clone().lerp(vb, t).normalize().multiplyScalar(5900);
            positions.push(v.x, v.y, v.z);
          }
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export function createConstellationLines(date: Date) {
  const geometry = createConstellationGeometry(date);
  const material = new THREE.LineBasicMaterial({
    color: 0x779aa7,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const ground = { value: 1 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms['landscapeClip'] = ground;
    shader.vertexShader =
      constellationVertexHeader +
      shader.vertexShader.replace('#include <project_vertex>', constellationVertexProject);
    shader.fragmentShader =
      constellationFragmentHeader +
      shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        constellationFragmentClipping,
      );
  };
  const lines = new THREE.LineSegments(geometry, material);
  lines.renderOrder = 4;
  prepareProjection(lines);
  return { lines, material, ground };
}

export function createHorizontalGrid() {
  const positions: number[] = [];
  for (let alt = 0; alt <= 75; alt += 15) {
    for (let az = 0; az < 360; az += 3) {
      for (const a of [az, az + 3]) {
        const p = sphericalToCartesian(5800, a * DEG, alt * DEG);
        positions.push(p.x, p.y, p.z);
      }
    }
  }
  for (let az = 0; az < 360; az += 30) {
    for (let alt = 0; alt < 90; alt += 3) {
      for (const a of [alt, alt + 3]) {
        const p = sphericalToCartesian(5800, az * DEG, a * DEG);
        positions.push(p.x, p.y, p.z);
      }
    }
  }
  const lines = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    ),
    new THREE.LineBasicMaterial({
      color: 0x466b83,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  prepareProjection(lines);
  return lines;
}

export function createLandscape() {
  const group = new THREE.Group();
  const terrainMaterial = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      skyMeter: { value: null },
      directIrradiance: { value: new THREE.Vector3() },
      horizonCoefficients: { value: new THREE.Vector4(...HORIZON_COEFFICIENTS_DEG) },
      horizonHarmonics: { value: new THREE.Vector3(...HORIZON_HARMONICS) },
    },
    vertexShader: landscapeVertex,
    fragmentShader: landscapeFragment,
  });
  group.userData['terrainMaterial'] = terrainMaterial;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), terrainMaterial);
  ground.renderOrder = 20;
  group.add(ground);
  prepareProjection(group);
  return group;
}
