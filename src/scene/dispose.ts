import * as THREE from "three";

export function disposeObjectTree(root: THREE.Object3D) {
  const disposed = new Set<
    THREE.BufferGeometry | THREE.Material | THREE.Texture
  >();
  function releaseMaterial(material?: THREE.Material) {
    if (!material || disposed.has(material)) return;
    disposed.add(material);
    const values = Object.values(material);
    if (material instanceof THREE.ShaderMaterial)
      values.push(
        ...Object.values(material.uniforms).map((uniform) => uniform.value),
      );
    for (const value of values) {
      if (value instanceof THREE.Texture && !disposed.has(value)) {
        disposed.add(value);
        value.dispose();
      }
    }
    material.dispose();
  }
  root.traverse((object) => {
    const mesh = object as
      | THREE.Mesh
      | THREE.Points
      | THREE.Sprite
      | THREE.Line;

    if ("geometry" in mesh && mesh.geometry) {
      if (!disposed.has(mesh.geometry)) {
        disposed.add(mesh.geometry);
        mesh.geometry.dispose();
      }
    }

    if ("material" in mesh) {
      const material = mesh.material;

      if (Array.isArray(material)) {
        material.forEach(releaseMaterial);
      } else {
        releaseMaterial(material as THREE.Material | undefined);
      }
    }
  });
}
