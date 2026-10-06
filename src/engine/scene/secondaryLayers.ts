import * as THREE from 'three';
import { starByHip, starDirection } from './catalog';
import rawConstellations from '../../data/constellations.json';
import { DEG, sphericalToCartesian } from './math';
import milkyWayVertex from './shaders/milky-way.vert.glsl?raw';
import milkyWayFragment from './shaders/milky-way.frag.glsl?raw';
import constellationVertexHeader from './shaders/constellation-line.vert-header.glsl?raw';
import constellationVertexProject from './shaders/constellation-line.vert-project.glsl?raw';
import constellationFragmentHeader from './shaders/constellation-line.frag-header.glsl?raw';
import constellationFragmentClipping from './shaders/constellation-line.frag-clipping.glsl?raw';
import landscapeVertex from './shaders/landscape.vert.glsl?raw';
import landscapeFragment from './shaders/landscape.frag.glsl?raw';
import { transportShader } from './lighting';
export { createDirectionLabels, createTextSprite } from './text';

/** Illustrative diffuse galactic field in the J2000 frame, separate from stars. */
export function createMilkyWay() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: { opacity: { value: 1 }, ground: { value: 1 } },
    vertexShader: milkyWayVertex,
    fragmentShader: transportShader + milkyWayFragment,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(7500, 48, 24), material);
  mesh.renderOrder = -80;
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
  return new THREE.LineSegments(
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
}

export function createLandscape() {
  const shape: number[] = [];
  const horizon = (az: number) =>
    (0.32 + 0.55 * Math.sin(az * 5) + 0.32 * Math.sin(az * 13) + 0.1 * Math.sin(az * 39)) * DEG;
  // Both ends use the same horizon; the old omitted harmonic left steps at zoom.
  const segments = 1440;
  for (let i = 0; i < segments; i++) {
    const az = (i * 2 * Math.PI) / segments,
      nextAz = ((i + 1) * 2 * Math.PI) / segments;
    const top = sphericalToCartesian(400, az, horizon(az));
    const next = sphericalToCartesian(400, nextAz, horizon(nextAz));
    shape.push(top.x, top.y, top.z, next.x, next.y, next.z, top.x, -300, top.z);
    shape.push(next.x, next.y, next.z, next.x, -300, next.z, top.x, -300, top.z);
  }
  const group = new THREE.Group();
  const terrainMaterial = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      skyMeter: { value: null },
      directIrradiance: { value: new THREE.Vector3() },
    },
    vertexShader: landscapeVertex,
    fragmentShader: landscapeFragment,
  });
  group.userData['terrainMaterial'] = terrainMaterial;
  const silhouette = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(shape, 3)),
    terrainMaterial,
  );
  silhouette.renderOrder = 20;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(9000, 64), terrainMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1;
  ground.renderOrder = 19;
  group.add(silhouette, ground);
  return group;
}
