import * as THREE from 'three';
import { compilePass } from './warmup.ts';
import meterFragment from './shaders/sky-meter.frag.glsl?raw';
import vertex from './shaders/display.vert.glsl?raw';

export interface AtmosphereDiagnostics {
  exposure: number;
  photopic: number;
  diffuseIrradiance: number;
  fieldLuminance: number;
}

/** GPU metering and temporal adaptation; no CPU readback in the frame loop. */
export function createSkyMeter(uniforms: Record<string, THREE.IUniform>) {
  const targets = [0, 1].map(
    () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.FloatType,
        depthBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      }),
  );
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...uniforms,
      skyTexture: { value: null },
      exposureHistory: { value: targets[1]!.texture },
      deltaSeconds: { value: 0 },
      exposureBias: { value: 0 },
      exposureLimit: { value: 12000 },
      initialized: { value: 0 },
      sourceGazeRadiance: { value: 0 },
      eyeVision: { value: 1 },
    },
    vertexShader: vertex,
    fragmentShader: meterFragment,
  });
  const scene = new THREE.Scene();
  const geometry = new THREE.PlaneGeometry(2, 2);
  scene.add(new THREE.Mesh(geometry, material));
  const camera = new THREE.Camera();
  let index = 0;
  let lastTarget = targets[1]!;
  return {
    compile(renderer: THREE.WebGLRenderer) {
      return compilePass(renderer, scene, camera, targets[0]!);
    },
    update(
      renderer: THREE.WebGLRenderer,
      sky: THREE.Texture,
      dt: number,
      bias: number,
      limit: number,
      sourceGazeRadiance: number,
      eye: boolean,
    ) {
      if (material.uniforms['initialized']!.value === 0) {
        renderer.setRenderTarget(lastTarget);
        renderer.clear();
      }
      const output = targets[index]!;
      material.uniforms['skyTexture']!.value = sky;
      material.uniforms['exposureHistory']!.value = lastTarget.texture;
      material.uniforms['deltaSeconds']!.value = dt;
      material.uniforms['exposureBias']!.value = bias;
      material.uniforms['exposureLimit']!.value = limit;
      material.uniforms['sourceGazeRadiance']!.value = sourceGazeRadiance;
      material.uniforms['eyeVision']!.value = eye ? 1 : 0;
      renderer.setRenderTarget(output);
      renderer.render(scene, camera);
      lastTarget = output;
      index = 1 - index;
      material.uniforms['initialized']!.value = 1;
      return output.texture;
    },
    /** Explicit lab inspection only: never called by production rendering. */
    inspect(renderer: THREE.WebGLRenderer): AtmosphereDiagnostics {
      const pixels = new Float32Array(4);
      renderer.readRenderTargetPixels(lastTarget, 0, 0, 1, 1, pixels);
      return {
        exposure: pixels[0]!,
        photopic: pixels[1]!,
        diffuseIrradiance: pixels[2]!,
        fieldLuminance: pixels[3]!,
      };
    },
    dispose() {
      targets.forEach((target) => target.dispose());
      geometry.dispose();
      material.dispose();
    },
  };
}
