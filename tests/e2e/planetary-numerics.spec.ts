import { test, expect } from '@playwright/test';

// Compile the production shader libraries and read RGBA32F results. Expected
// values below come from analytic geometry/integrals, not the CPU implementation.
test('WebGL2 planetary libraries match independent numerical references', async ({ page }) => {
  await page.route('**/__planetary_reference__', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Planetary numerical reference</title>',
    }),
  );
  await page.goto('/__planetary_reference__');
  const result = await page.evaluate(async () => {
    const threeUrl = '/node_modules/.vite/deps/three.js';
    const geometryUrl = '/src/engine/scene/shaders/planet-geometry.glsl?raw';
    const mediumUrl = '/src/engine/scene/shaders/planet-medium.glsl?raw';
    const brdfUrl = '/src/engine/scene/shaders/planet-brdf.glsl?raw';
    const fieldsUrl = '/src/engine/scene/planetaryFields.ts';
    const THREE = await import(threeUrl);
    const [{ default: geometry }, { default: medium }, { default: brdf }, fields] =
      await Promise.all([
        import(geometryUrl),
        import(mediumUrl),
        import(brdfUrl),
        import(fieldsUrl),
      ]);
    const renderer = new THREE.WebGLRenderer();
    renderer.setSize(1, 1);
    renderer.debug.onShaderError = (
      gl: WebGLRenderingContext,
      program: WebGLProgram,
      vertex: WebGLShader,
      fragment: WebGLShader,
    ) => {
      throw new Error(
        [
          gl.getProgramInfoLog(program),
          gl.getShaderInfoLog(vertex),
          gl.getShaderInfoLog(fragment),
        ].join('\n'),
      );
    };
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false });
    const packed = new Float32Array(2 * 2 * 3 * 4);
    for (let group = 0; group < 3; group++)
      for (let pixel = 0; pixel < 4; pixel++)
        for (let band = 0; band < 4; band++)
          packed[(group * 4 + pixel) * 4 + band] = group * 4 + band + 1;
    const physical = fields.numericTexture(packed, 2, 6);
    const heights = fields.numericTexture(
      new Float32Array([0.5, 0.5, 0.5, 0.5]),
      2,
      2,
      THREE.RedFormat,
    );
    const range = fields.numericTexture(new Float32Array([0.5, 0.5, 0, 1]), 1, 1);
    const cloud = fields.numericTexture(new Float32Array([0, 2, 0, 2]), 2, 2, THREE.RedFormat);
    const cachedTransmission = fields.numericTexture(
      new Float32Array(4).fill(Math.exp(-0.2)),
      1,
      1,
    );
    const blockedTransmission = fields.numericTexture(new Float32Array(4), 1, 1);
    const uniforms = {
      referenceRadii: { value: new THREE.Vector3(1, 1, 1) },
      hasHeight: { value: 1 },
      heightDatum: { value: 1 },
      heightHierarchy: { value: range },
      heightField: { value: heights },
      heightLevelCount: { value: 1 },
      heightLevelRects: { value: Array.from({ length: 16 }, () => new THREE.Vector4(0, 0, 1, 1)) },
      heightMapping: { value: new THREE.Vector4(1, -1, 0, 0) },
      heightSize: { value: new THREE.Vector2(2, 2) },
      physicalField: { value: physical },
      physicalSize: { value: new THREE.Vector2(2, 2) },
      physicalGroups: { value: 3 },
      physicalMapping: { value: new THREE.Vector4(1, -1, 0, 0) },
      layerGeometry: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 1, 1e8, 0)) },
      testCase: { value: 0 },
      materialKind: { value: 3 },
      hasPhysicalField: { value: 0 },
      hasOceanMask: { value: 0 },
      reflectanceBands: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      oceanParameters: { value: new THREE.Vector3(1.33, 0, 0) },
      oceanDiffuse: {
        value: [
          new THREE.Vector4(0.01, 0.02, 0.03, 0.04),
          new THREE.Vector4(),
          new THREE.Vector4(),
        ],
      },
      hasCloudState: { value: 1 },
      cloudLayer: { value: 0 },
      cloudFraction: { value: 0.5 },
      cloudState0: { value: cloud },
      cloudState1: { value: cloud },
      cloudMapping0: { value: new THREE.Vector4(1, -1, 0, 0) },
      cloudMapping1: { value: new THREE.Vector4(-1, -1, 0, 0) },
      cloudAdvection: { value: new THREE.Vector2(0.25, 0.25) },
      layerCount: { value: 1 },
      atmosphereTop: { value: 1 },
      layerDepth: {
        value: Array.from({ length: 12 }, () => new THREE.Vector4(0.2, 0.2, 0.2, 0.2)),
      },
      planetaryTransmission: { value: cachedTransmission },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader:
        geometry +
        medium +
        brdf +
        `
        uniform int testCase;
        void main() {
          if (testCase == 0) gl_FragColor = vec4(traceTerrain(vec3(0,0,1.5), vec3(0,0,1)), traceTerrain(vec3(1.5,-2,0), vec3(0,1,0)), rayEllipsoid(vec3(1000000,1.5,0), vec3(-1,0,0), vec3(1)).y, 1);
          else if (testCase == 1) gl_FragColor = physicalSample(vec3(0,0,1), 1);
          else if (testCase == 2) gl_FragColor = physicalSample(vec3(0,0,-1), 1);
          else if (testCase == 3) gl_FragColor = segmentIntegral(vec4(0, 1e-10, 1e-5, 0.1), 10.0);
          else if (testCase == 4) gl_FragColor = vec4(densityAt(0, 0.5));
          else if (testCase == 5) gl_FragColor = evaluateBrdf(vec3(0,0,1), vec3(0,0,1), normalize(vec3(1,0,1)), normalize(vec3(1,0,1)), 0);
          else if (testCase == 6) gl_FragColor = vec4(cloudMultiplier(0, vec3(1,0,0)));
          else if (testCase == 7) gl_FragColor = vec4(phaseDensity(1.0, 0.5, 1), phaseDensity(-1.0, 0.5, 1), phaseDensity(0.0, 0.0, 0), phaseDensity(1.0, 0.0, 0));
          else gl_FragColor = mediumSunTransmission(vec3(1,0,0), vec3(1,0,0), 0);
        }`,
    });
    const scene = new THREE.Scene(),
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material),
      camera = new THREE.Camera();
    scene.add(mesh);
    const read = (testCase: number) => {
      uniforms.testCase.value = testCase;
      uniforms.cloudFraction.value = testCase === 9 ? 1 : testCase >= 8 ? 0 : 0.5;
      if (testCase === 10) {
        uniforms.planetaryTransmission.value = blockedTransmission;
        uniforms.layerDepth.value[0]!.set(1000, 1000, 1000, 1000);
      }
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      const data = new Float32Array(4);
      renderer.readRenderTargetPixels(target, 0, 0, 1, 1, data);
      return Array.from(data);
    };
    try {
      const numerical = Array.from({ length: 11 }, (_, i) => read(i));
      const extrema = [];
      for (const [width, height] of [
        [3, 5],
        [17, 2],
        [2, 17],
      ]) {
        const values = Float32Array.from({ length: width! * height! }, (_, i) => i - 7);
        const input = fields.numericTexture(values, width, height, THREE.RedFormat);
        const hierarchy = fields.createHeightHierarchy(input, width, height);
        hierarchy.render(renderer);
        const sample = new THREE.ShaderMaterial({
          uniforms: { atlas: { value: hierarchy.texture }, rect: { value: hierarchy.top } },
          vertexShader: material.vertexShader,
          fragmentShader:
            'uniform sampler2D atlas; uniform vec4 rect; void main() { gl_FragColor = texture2D(atlas, rect.xy + rect.zw*0.5); }',
          depthTest: false,
          depthWrite: false,
        });
        mesh.material = sample;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        const data = new Float32Array(4);
        renderer.readRenderTargetPixels(target, 0, 0, 1, 1, data);
        extrema.push({
          actual: Array.from(data.slice(0, 2)),
          expected: [Math.min(...values), Math.max(...values)],
        });
        sample.dispose();
        hierarchy.dispose();
        input.dispose();
      }
      return { numerical, extrema, glError: renderer.getContext().getError() };
    } finally {
      mesh.geometry.dispose();
      material.dispose();
      target.dispose();
      physical.dispose();
      heights.dispose();
      range.dispose();
      cloud.dispose();
      cachedTransmission.dispose();
      blockedTransmission.dispose();
      renderer.dispose();
    }
  });
  expect(result.glError).toBe(0);
  expect(result.numerical.flat().every(Number.isFinite)).toBe(true);
  expect(result.numerical[0]![0]).toBeCloseTo(0, 6);
  // Near tangency, root error scales with sqrt(float32 epsilon), rather than epsilon.
  expect(result.numerical[0]![1]).toBeCloseTo(2, 3);
  expect(result.numerical[0]![2]).toBe(-1);
  expect(result.numerical[1]).toEqual([5, 6, 7, 8]);
  expect(result.numerical[2]).toEqual([5, 6, 7, 8]);
  for (const [band, extinction] of [0, 1e-10, 1e-5, 0.1].entries()) {
    const expected = extinction === 0 ? 10 : -Math.expm1(-extinction * 10) / extinction;
    expect(result.numerical[3]![band]! / expected).toBeCloseTo(1, 6);
  }
  expect(result.numerical[4]![0]).toBeCloseTo(1, 6);
  // Common specular term cancels; spectral diffuse differences must survive upload/GLSL.
  expect(result.numerical[5]![3]! - result.numerical[5]![0]!).toBeCloseTo(0.03 / Math.PI, 6);
  expect(result.numerical[6]![0]).toBeCloseTo(1, 6);
  expect(result.numerical[7]![0]).toBeCloseTo(1.5 / Math.PI, 6);
  expect(result.numerical[7]![1]).toBeCloseTo(1 / (18 * Math.PI), 6);
  expect(result.numerical[7]![2]).toBeCloseTo(3 / (16 * Math.PI), 6);
  expect(result.numerical[7]![3]).toBeCloseTo(3 / (8 * Math.PI), 6);
  expect(result.numerical[8]![0]).toBeCloseTo(1, 6);
  expect(result.numerical[9]![0]).toBeCloseTo(Math.exp(-0.4), 6);
  expect(result.numerical[10]).toEqual([0, 0, 0, 0]);
  for (const bounds of result.extrema) expect(bounds.actual).toEqual(bounds.expected);
});
