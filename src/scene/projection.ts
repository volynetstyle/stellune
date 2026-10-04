import * as THREE from "three";
import shader from "./shaders/projection.glsl?raw";
import type { AngularProjection } from "../observation/projection";

/** One shared angular transform for source geometry, sky sampling and UI overlays. */
export function createProjectionUniforms() {
  return {
    angularMode: { value: 1 },
    displayGeometry: { value: new THREE.Vector4(1, 1, 600, .1) },
    eyeOffset: { value: new THREE.Vector2() },
    angularViewport: { value: new THREE.Vector2(1, 1) },
    skyViewRotation: { value: new THREE.Matrix3() },
    skyWorldRotation: { value: new THREE.Matrix3() },
  };
}
export type ProjectionUniforms = ReturnType<typeof createProjectionUniforms>;
export function updateProjectionUniforms(u: ProjectionUniforms, p: AngularProjection,
  camera: THREE.Camera, width: number, height: number) {
  u.angularMode.value = p.mode === "human-wide" ? 1 : p.mode === "survey" ? 2 : 0;
  u.displayGeometry.value.set(p.halfWidth, p.halfHeight, p.distance, p.exactRadius);
  u.eyeOffset.value.set(p.eyeX, p.eyeY);
  u.angularViewport.value.set(width, height);
  u.skyWorldRotation.value.setFromMatrix4(camera.matrixWorld);
  u.skyViewRotation.value.copy(u.skyWorldRotation.value).transpose();
}
export { shader as projectionShader };

export function bindAngularMaterial(material: THREE.Material, u: ProjectionUniforms) {
  if (material.userData["angularProjection"]) return;
  material.userData["angularProjection"] = true;
  if (material instanceof THREE.ShaderMaterial) {
    Object.assign(material.uniforms, u);
    return;
  }
  const previous = material.onBeforeCompile;
  const previousCacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = (program, renderer) => {
    previous.call(material, program, renderer);
    Object.assign(program.uniforms, u);
    program.vertexShader = shader + program.vertexShader;
    // Sprites and UI markers keep their screen-space footprint around the warped anchor.
    if (material instanceof THREE.SpriteMaterial) {
      program.vertexShader = program.vertexShader.replace("gl_Position = projectionMatrix * mvPosition;", `
        vec3 anchor=(modelMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;
        vec3 projected=angularNdc(skyViewRotation*anchor);
        gl_Position=vec4(projected.xy+alignedPosition*projectionMatrix[1][1]/length(anchor)*vec2(1.0/(displayGeometry.x/displayGeometry.y),1.0),projected.z>0.5?0.0:2.0,1.0);`);
    } else {
      program.vertexShader = program.vertexShader.replace("#include <project_vertex>", `
        vec4 mvPosition=modelViewMatrix*vec4(transformed,1.0);
        gl_Position=angularPosition((modelMatrix*vec4(transformed,1.0)).xyz);`);
    }
  };
  material.customProgramCacheKey = () => "stellune-angular-v1:" + previousCacheKey;
  material.needsUpdate = true;
}
export function bindAngularTree(root: THREE.Object3D, u: ProjectionUniforms) {
  root.traverse((object) => {
    object.frustumCulled = false;
    const material = (object as THREE.Mesh).material;
    if (material) for (const item of Array.isArray(material) ? material : [material]) bindAngularMaterial(item, u);
  });
}
