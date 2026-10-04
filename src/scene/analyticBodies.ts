import * as THREE from "three";
import type { ObservedRadiator } from "../observation/model";
import { createPointMaterial } from "./radiance";
import { earthshineIrradiance } from "../observation/earthshine";
import { magnitudeToVBandIrradiance } from "../observation/radiometry";
import analyticBodyVertex from "./shaders/analytic-body.vert.glsl?raw";
import analyticBodyFragment from "./shaders/analytic-body.frag.glsl?raw";
import { projectionShader } from "./projection";
import { transportShader } from "./lighting";
import {
  projectDirection,
  type AngularProjection,
} from "../observation/projection";

export interface AnalyticBody {
  group: THREE.Group;
  disk: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  point: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  update(
    radiator: ObservedRadiator,
    camera: THREE.PerspectiveCamera,
    height: number,
    projection: AngularProjection,
  ): void;
}
export function createAnalyticBody(radiator: ObservedRadiator): AnalyticBody {
  const blockerCapacity = Math.max(1, radiator.occluders.length);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      light: { value: new THREE.Vector3(0, 0, 1) },
      radiance: { value: 1 },
      resolved: { value: 1 },
      sourceCenter: { value: new THREE.Vector3() },
      sourceRadius: { value: 1 },
      observerCenter: { value: new THREE.Vector3() },
      blockers: {
        value: Array.from(
          { length: blockerCapacity },
          () => new THREE.Vector4(),
        ),
      },
      blockerCount: { value: 0 },
      emissive: { value: radiator.shape.surface === "emissive" ? 1 : 0 },
      scatteringLaw: {
        value: radiator.shape.surface === "lommel-seeliger" ? 1 : 0,
      },
      albedo: { value: null },
      hasAlbedo: { value: 0 },
      transmission: { value: new THREE.Vector3(1, 1, 1) },
      color: { value: new THREE.Color(radiator.geometry.color) },
      poleAngle: { value: 0 },
      skyRadiance: { value: null },
      viewportSize: { value: new THREE.Vector2(1, 1) },
      radiusPixels: { value: 1 },
      secondaryLight: { value: new THREE.Vector3(0, 0, 1) },
      secondaryRadiance: { value: 0 },
      diskBounds: { value: new THREE.Vector4() },
      bodyDirection: { value: new THREE.Vector3() },
      bodyRight: { value: new THREE.Vector3() },
      bodyUp: { value: new THREE.Vector3() },
      bodyAngularRadius: { value: 1 },
    },
    vertexShader: analyticBodyVertex,
    fragmentShader:
      projectionShader +
      transportShader +
      analyticBodyFragment.replaceAll(
        "__BLOCKER_CAPACITY__",
        String(blockerCapacity),
      ),
  });
  let closed = false;
  let albedoPixels: ImageData | null = null;
  const linear = (value: number) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  if (radiator.shape.albedoMap) {
    new THREE.TextureLoader().load(
      radiator.shape.albedoMap,
      (texture) => {
        if (closed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = THREE.SRGBColorSpace;
        const image = texture.image as HTMLImageElement;
        const sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = image.width;
        sampleCanvas.height = image.height;
        const context = sampleCanvas.getContext("2d", {
          willReadFrequently: true,
        });
        if (context) {
          context.drawImage(image, 0, 0);
          albedoPixels = context.getImageData(0, 0, image.width, image.height);
        }
        material.uniforms["albedo"]!.value = texture;
        material.uniforms["hasAlbedo"]!.value = 1;
      },
      undefined,
      () => {
        /* Neutral photometric surface remains available offline. */
      },
    );
    material.addEventListener("dispose", () => {
      closed = true;
    });
  }
  const disk = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  disk.frustumCulled = false;
  const pointGeometry = new THREE.BufferGeometry();
  pointGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([0, 0, 0], 3),
  );
  pointGeometry.setAttribute(
    "flux",
    new THREE.Float32BufferAttribute([radiator.irradiance], 1),
  );
  pointGeometry.setAttribute(
    "magnitude",
    new THREE.Float32BufferAttribute([radiator.geometry.magnitude], 1),
  );
  const color = new THREE.Color(radiator.geometry.color);
  const colorLuminance = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  pointGeometry.setAttribute(
    "sourceColor",
    new THREE.Float32BufferAttribute(
      [
        color.r / colorLuminance,
        color.g / colorLuminance,
        color.b / colorLuminance,
      ],
      3,
    ),
  );
  const point = new THREE.Points(pointGeometry, createPointMaterial());
  point.material.uniforms["refraction"]!.value = 0;
  point.material.uniforms["scintillation"]!.value = 0;
  point.frustumCulled = false;
  const group = new THREE.Group();
  group.add(disk, point);
  disk.renderOrder = -30;
  point.renderOrder = -30;
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const toward = new THREE.Vector3();
  const center = new THREE.Vector3();
  const lightVector = new THREE.Vector3();
  const poleVector = new THREE.Vector3();
  const converted = new THREE.Vector3();
  const earthToSun = new THREE.Vector3();
  const earthToMoon = new THREE.Vector3();
  const projectionRotation = new THREE.Matrix3();
  const angularDirection = new THREE.Vector3();
  const limbDirection = new THREE.Vector3();

  function convert(v: THREE.Vector3, radiusAu: number) {
    return v.set(v.dot(right), v.dot(up), v.dot(toward)).divideScalar(radiusAu);
  }
  return { group, disk, point, update };

  function update(
    r: ObservedRadiator,
    camera: THREE.PerspectiveCamera,
    height: number,
    projection: AngularProjection,
  ) {
    group.position.copy(r.direction).multiplyScalar(1000);
    // Tangent basis belongs to the observed direction, independent of screen position.
    disk.up.set(0, 1, 0);
    disk.lookAt(0, 0, 0);
    right.set(1, 0, 0).applyQuaternion(disk.quaternion);
    up.set(0, 1, 0).applyQuaternion(disk.quaternion);
    toward.set(0, 0, 1).applyQuaternion(disk.quaternion);
    material.uniforms["bodyDirection"]!.value.copy(r.direction);
    material.uniforms["bodyRight"]!.value.copy(right);
    material.uniforms["bodyUp"]!.value.copy(up);
    material.uniforms["bodyAngularRadius"]!.value = r.geometry.angularRadius;
    const rotation = projectionRotation.setFromMatrix4(
      camera.matrixWorldInverse,
    );
    const direction = angularDirection.set(
      r.direction.x,
      r.direction.y,
      r.direction.z,
    );
    const projectedCenter = projectDirection(
      limbDirection.copy(direction).applyMatrix3(rotation),
      projection,
    );
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    // Project the angular limb, rather than enlarging a sprite in the wide field.
    for (let i = 0; i < 64; i++) {
      const angle = (i * Math.PI) / 32;
      const limb = limbDirection
        .copy(direction)
        .multiplyScalar(Math.cos(r.geometry.angularRadius))
        .addScaledVector(
          right,
          Math.sin(r.geometry.angularRadius) * Math.cos(angle),
        )
        .addScaledVector(
          up,
          Math.sin(r.geometry.angularRadius) * Math.sin(angle),
        )
        .applyMatrix3(rotation);
      const screen = projectDirection(limb, projection);
      minX = Math.min(minX, screen.x);
      maxX = Math.max(maxX, screen.x);
      minY = Math.min(minY, screen.y);
      maxY = Math.max(maxY, screen.y);
    }
    const radiusPixels = Math.max(
      ((maxX - minX) * height * camera.aspect) / 4,
      ((maxY - minY) * height) / 4,
    );
    const resolved = THREE.MathUtils.smoothstep(radiusPixels, 0.3, 1.5);
    material.uniforms["radiusPixels"]!.value = radiusPixels;
    material.uniforms["diskBounds"]!.value.set(
      (minX + maxX) / 2,
      (minY + maxY) / 2,
      (maxX - minX) / 2 + 2 / (height * camera.aspect),
      (maxY - minY) / 2 + 2 / height,
    );
    center.copy(r.physicalCenter);
    lightVector.copy(r.incomingLight.center).sub(center).normalize();
    const light = material.uniforms["light"]!.value as THREE.Vector3;
    light.set(
      lightVector.dot(right),
      lightVector.dot(up),
      lightVector.dot(toward),
    );
    const pole = r.shape.northPole ? poleVector.copy(r.shape.northPole) : up;
    const poleAngle = Math.atan2(pole.dot(right), pole.dot(up));
    material.uniforms["poleAngle"]!.value = poleAngle;
    material.uniforms["sourceCenter"]!.value.copy(
      convert(
        converted.copy(r.incomingLight.center).sub(center),
        r.shape.radiusAu,
      ),
    );
    material.uniforms["observerCenter"]!.value.copy(
      convert(converted.copy(center).negate(), r.shape.radiusAu),
    );
    material.uniforms["sourceRadius"]!.value =
      r.incomingLight.radius / r.shape.radiusAu;
    const blockers = material.uniforms["blockers"]!.value as THREE.Vector4[];
    r.occluders.forEach((blocker, i) => {
      const v = convert(
        converted.copy(blocker.center).sub(center),
        r.shape.radiusAu,
      );
      blockers[i]!.set(v.x, v.y, v.z, blocker.radius / r.shape.radiusAu);
    });
    material.uniforms["blockerCount"]!.value = r.occluders.length;
    let average = 0;
    let surfaceAverage = 0;
    let samples = 0;
    for (let y = -15; y <= 15; y++)
      for (let x = -15; x <= 15; x++) {
        const nx = x / 15,
          ny = y / 15,
          d = nx * nx + ny * ny;
        if (d >= 1) continue;
        const nz = Math.sqrt(1 - d);
        const mu = Math.max(0, nx * light.x + ny * light.y + nz * light.z);
        const photometry =
          r.shape.surface === "emissive"
            ? 1 - 0.35 * (1 - nz)
            : r.shape.surface === "lommel-seeliger"
              ? mu / Math.max(0.025, mu + nz)
              : mu;
        let surfaceLuminance = colorLuminance;
        if (albedoPixels) {
          const ca = Math.cos(poleAngle),
            sa = Math.sin(poleAngle);
          const mx = ca * nx - sa * ny,
            my = sa * nx + ca * ny;
          const u = Math.atan2(mx, nz) / (2 * Math.PI) + 0.5,
            v = Math.asin(my) / Math.PI + 0.5;
          const px = Math.min(
            albedoPixels.width - 1,
            Math.floor(u * albedoPixels.width),
          );
          const py = Math.min(
            albedoPixels.height - 1,
            Math.floor((1 - v) * albedoPixels.height),
          );
          const offset = (py * albedoPixels.width + px) * 4;
          surfaceLuminance =
            linear(albedoPixels.data[offset]! / 255) * 0.2126 +
            linear(albedoPixels.data[offset + 1]! / 255) * 0.7152 +
            linear(albedoPixels.data[offset + 2]! / 255) * 0.0722;
        }
        average += photometry * surfaceLuminance;
        surfaceAverage += surfaceLuminance;
        samples++;
      }
    average = Math.max(0.001, average / Math.max(1, samples));
    material.uniforms["radiance"]!.value =
      r.irradiance /
      (Math.PI * r.geometry.angularRadius * r.geometry.angularRadius * average);
    let secondaryFlux = 0;
    material.uniforms["secondaryRadiance"]!.value = 0;
    if (r.shape.surface === "lommel-seeliger" && r.occluders[0]) {
      const earth = r.occluders[0];
      earthToSun.copy(r.incomingLight.center).sub(earth.center);
      earthToMoon.copy(r.physicalCenter).sub(earth.center);
      const earthDistance = earthToMoon.length();
      const earthLight = earthshineIrradiance(
        magnitudeToVBandIrradiance(-26.74) / earthToSun.lengthSq(),
        earth.radius,
        earthDistance,
        earthToSun.normalize().dot(earthToMoon.normalize()),
      );
      // Mean lunar reflectance 0.072; texture supplies relative albedo detail.
      material.uniforms["secondaryRadiance"]!.value =
        (earthLight * 0.072) /
        Math.PI /
        Math.max(0.001, surfaceAverage / Math.max(1, samples));
      const secondaryLight = material.uniforms["secondaryLight"]!
        .value as THREE.Vector3;
      earthToMoon.negate();
      secondaryLight.set(
        earthToMoon.dot(right),
        earthToMoon.dot(up),
        earthToMoon.dot(toward),
      );
      secondaryFlux =
        (2 / 3) * 0.072 * earthLight * r.geometry.angularRadius ** 2;
    }
    material.uniforms["resolved"]!.value = resolved;
    point.material.uniforms["pointWeight"]!.value =
      (1 - resolved) * r.visibility;
    pointGeometry.getAttribute("flux").setX(0, r.irradiance + secondaryFlux);
    pointGeometry.getAttribute("flux").needsUpdate = true;
    pointGeometry.getAttribute("magnitude").setX(0, r.geometry.magnitude);
    pointGeometry.getAttribute("magnitude").needsUpdate = true;
    disk.visible =
      resolved > 0.001 &&
      projectedCenter.eccentricity < 1.77 &&
      (projection.mode !== "true-scale" || projectedCenter.eccentricity < Math.PI/2-r.geometry.angularRadius) &&
      maxX >= -1 &&
      minX <= 1 &&
      maxY >= -1 &&
      minY <= 1;
    point.visible = resolved < 0.999;
  }
}
