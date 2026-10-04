import { readFile, writeFile } from "node:fs/promises";
import { test, expect } from "../fixtures/stellune";
import { direction, referenceSky, type SkyInput } from "../reference/skyBrightness";
import { LOCATIONS } from "../../src/astronomy/locations";

test("HDR output follows screen density changes without CSS resizing", async ({ page, browserName, stellune }) => {
  test.skip(browserName !== "chromium", "Runtime screen-density emulation uses Chromium CDP");
  await stellune.open();
  const session = await page.context().newCDPSession(page);
  for (const deviceScaleFactor of [1.25, 2, 1]) {
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 901, height: 701, deviceScaleFactor, mobile: false,
    });
    await expect.poll(() => page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>("#sky-viewport")!;
      const ratio = Math.min(devicePixelRatio, 1.75);
      return canvas.width === Math.floor(canvas.clientWidth * ratio) &&
        canvas.height === Math.floor(canvas.clientHeight * ratio);
    })).toBe(true);
  }
  await session.detach();
});

test("display dithering is screen fixed and breaks sub-LSB colour bands", async ({ page }) => {
  const source = await readFile("src/scene/shaders/display.frag.glsl", "utf8");
  await page.goto("/");
  const result = await page.evaluate(source => {
    const canvas = document.createElement("canvas");
    canvas.width = 256; canvas.height = 64;
    const gl = canvas.getContext("webgl2", { antialias: false })!;
    const compile = (type: number, text: string) => {
      const shader = gl.createShader(type)!; gl.shaderSource(shader, text); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)!);
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, "#version 300 es\nout vec2 uvCoord;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uvCoord=p;gl_Position=vec4(p*2.0-1.0,0,1);}"));
    const fragment = source.replace(/varying/g, "in").replace(/texture2D/g, "texture").replace(/gl_FragColor/g, "result");
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float;out vec4 result;\n" + fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program)!);
    gl.useProgram(program);
    const texture = (unit: number, width: number, pixels: Float32Array) => {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, 1, 0, gl.RGBA, gl.FLOAT, pixels);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    // A gradient spanning less than one output code would otherwise be a flat band.
    const pixels = new Float32Array(256 * 4);
    for (let x = 0; x < 256; x++) {
      const target = (25.25 + 0.5 * x / 255) / 255;
      let lo = 0, hi = 1;
      for (let i = 0; i < 40; i++) {
        const v = (lo + hi) / 2;
        const mapped = v * (2.51 * v + 0.03) / (v * (2.43 * v + 0.59) + 0.14);
        const srgb = mapped <= 0.0031308 ? mapped * 12.92 : 1.055 * mapped ** (1 / 2.4) - 0.055;
        if (srgb < target) lo = v; else hi = v;
      }
      pixels.set([lo, lo, lo, 1], x * 4);
    }
    texture(0, 256, pixels); texture(1, 1, new Float32Array([1, 1, 0, 0]));
    gl.uniform1i(gl.getUniformLocation(program, "radiance"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "exposureState"), 1);
    gl.uniform1f(gl.getUniformLocation(program, "eyeVision"), 0);
    gl.uniform1f(gl.getUniformLocation(program, "quantizationSteps"), 255);
    const draw = () => {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const output = new Uint8Array(256 * 64 * 4);
      gl.readPixels(0, 0, 256, 64, gl.RGBA, gl.UNSIGNED_BYTE, output);
      return output;
    };
    const first = draw(), second = draw();
    const codes = new Set<number>(); let sum = 0, mixedColumns = 0;
    for (let x = 0; x < 256; x++) {
      const column = new Set<number>();
      for (let y = 0; y < 64; y++) {
        const value = first[(y * 256 + x) * 4]!; codes.add(value); column.add(value); sum += value;
      }
      if (column.size > 1) mixedColumns++;
    }
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { identical: first.every((value, i) => value === second[i]), codes: [...codes], mean: sum / (256 * 64), mixedColumns };
  }, source);
  expect(result.identical).toBe(true);
  expect(result.codes.sort()).toEqual([25, 26]);
  expect(result.mean).toBeCloseTo(25.5, 1);
  expect(result.mixedColumns).toBe(256);
});

test("GPU sky luminance matches the double precision reference through twilight", async ({ page }, testInfo) => {
  const source = await readFile("src/scene/shaders/transport.glsl", "utf8") + await readFile("src/scene/shaders/sky-model.glsl", "utf8");
  const cases: SkyInput[] = [];
  for (const sunAltitude of [60, 10, 1, 0, -0.833, -3, -6, -12, -18, -30]) {
    for (const viewAltitude of [0, 15, 60, 90]) {
      for (const viewAzimuth of [0, 180]) cases.push({ sunAltitude, viewAltitude, viewAzimuth, moonAltitude: -20, moonMagnitude: -12.73 });
    }
  }
  for (const sunAltitude of [0, -6, -18]) {
    for (const delta of [-0.0001, 0.0001]) cases.push({ sunAltitude: sunAltitude + delta, viewAltitude: 45, viewAzimuth: 90, moonAltitude: -20, moonMagnitude: -12.73 });
  }
  for (const moonAltitude of [-1, 0, 0.001, 5, 15, 60]) {
    for (const moonMagnitude of [-12.73, -10.13]) cases.push({ sunAltitude: -30, viewAltitude: 30, viewAzimuth: 180, moonAltitude, moonMagnitude });
  }
  cases.push({ sunAltitude: 60, viewAltitude: 60, viewAzimuth: 0, moonAltitude: 20, moonMagnitude: -12.73, solarVisibility: 0, lunarVisibility: 0 });
  cases.push({ sunAltitude: -6, viewAltitude: 10, viewAzimuth: 0, moonAltitude: 30, moonMagnitude: -10.13, elevation: 3000 });
  await page.goto("/");
  const inputs = cases.map(input => ({ ...input, sun: direction(input.sunAltitude), moon: direction(input.moonAltitude, 180), view: direction(input.viewAltitude, input.viewAzimuth) }));
  const actual = await page.evaluate(({ source, inputs }) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const gl = canvas.getContext("webgl2")!;
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) throw new Error("Float WebGL2 required");
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!; gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)!);
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, "#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0,1);}"));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float;\n" + source + "\nuniform vec3 testDirection;out vec4 result;void main(){result=vec4(skyLuminanceComponents(testDirection),skyExtinction());}"));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program)!);
    gl.useProgram(program);
    const texture = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const framebuffer = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Incomplete float framebuffer");
    gl.uniform2f(gl.getUniformLocation(program, "calendar"), 2026, 10);
    gl.uniform1f(gl.getUniformLocation(program, "solarIrradiance"), 157.32044743546635);
    const output = inputs.map(input => {
      gl.uniform3fv(gl.getUniformLocation(program, "sunDirection"), input.sun);
      gl.uniform3fv(gl.getUniformLocation(program, "moonDirection"), input.moon);
      gl.uniform3fv(gl.getUniformLocation(program, "testDirection"), input.view);
      gl.uniform4f(gl.getUniformLocation(program, "observer"), 50.4501 * Math.PI / 180, input.elevation ?? 179, 15, 40);
      gl.uniform1f(gl.getUniformLocation(program, "moonMagnitude"), input.moonMagnitude);
      gl.uniform1f(gl.getUniformLocation(program, "sunVisibility"), input.solarVisibility ?? 1);
      gl.uniform1f(gl.getUniformLocation(program, "moonVisibility"), input.lunarVisibility ?? 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixels = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixels);
      return Array.from(pixels);
    });
    gl.deleteFramebuffer(framebuffer); gl.deleteTexture(texture); gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return output;
  }, { source, inputs });
  await writeFile(testInfo.outputPath("gpu-reference-comparison.json"), JSON.stringify(cases.map((input, i) => ({ input, expected: referenceSky(input), actual: actual[i] })), null, 2));
  let maxRelativeError = 0;
  cases.forEach((input, i) => {
    const expected = referenceSky(input);
    expected.forEach((value, channel) => {
      const measured = actual[i]![channel]!;
      expect(Number.isFinite(measured), JSON.stringify(input)).toBe(true);
      const relative = Math.abs(measured - value) / Math.max(1e-12, value);
      maxRelativeError = Math.max(maxRelativeError, relative);
      expect(relative, `case ${i}, channel ${channel}, ${JSON.stringify(input)}`).toBeLessThan(0.002);
    });
  });
  for (let i = 80; i < 86; i += 2) {
    const total = (sample: number[]) => sample[0]! + sample[1]! + sample[2]!;
    expect(Math.abs(total(actual[i]!) / total(actual[i + 1]!) - 1)).toBeLessThan(0.002);
  }
  await testInfo.attach("gpu-precision", { body: JSON.stringify({ cases: cases.length, maxRelativeError, actual }), contentType: "application/json" });
});

test("sunset stays illuminated through civil and nautical twilight", async ({ page, stellune }, testInfo) => {
  await stellune.open(true);
  const readings = [];
  for (const time of ["14:30", "14:50", "15:10", "15:25", "16:00", "17:00"]) {
    await stellune.preset({ date: `2026-10-24T${time}:00Z`, location: LOCATIONS[0]!,
      view: { azimuth: 256, altitude: 15, fov: 90 },
      layers: { atmosphere: true, landscape: true, labels: false, constellations: false, grid: false, milkyWay: false } });
    const reading = await page.evaluate(() => window.__stelluneLab!.atmosphere());
    expect(reading.fieldLuminance).toBeGreaterThan(0);
    expect(reading.diffuseIrradiance).toBeGreaterThan(0);
    expect(Number.isFinite(reading.exposure)).toBe(true);
    readings.push({ time, ...reading });
    await page.screenshot({ path: testInfo.outputPath(`twilight-${time.replace(":", "")}.png`),
      style: ".object-panel,.settings-panel,.sky-instructions{visibility:hidden !important}" });
  }
  expect(readings[2]!.fieldLuminance).toBeGreaterThan(readings[4]!.fieldLuminance * 10);
  expect(readings[4]!.fieldLuminance).toBeGreaterThan(readings[5]!.fieldLuminance);
  await writeFile(testInfo.outputPath("twilight-readings.json"), JSON.stringify(readings, null, 2));
});
