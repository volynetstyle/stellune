type Vector = { x: number; y: number; z: number };
type Surface = 'emissive' | 'lambert' | 'lommel-seeliger';
export interface AlbedoPixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
export interface SurfacePhotometrySample {
  average: number;
  surfaceAverage: number;
}

// Shared projected-disc quadrature and sRGB lookup, allocated once.
const normals: Vector[] = [];
for (let y = -15; y <= 15; y++)
  for (let x = -15; x <= 15; x++) {
    const nx = x / 15,
      ny = y / 15,
      d = nx * nx + ny * ny;
    if (d < 1) normals.push({ x: nx, y: ny, z: Math.sqrt(1 - d) });
  }
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const value = i / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

/** Texture projection and normalization depend on body phase/pole, never camera zoom.
 * 10^-5 rad light and 10^-4 rad pole tolerances bound reuse during normal playback. */
export function createSurfacePhotometry(surface: Surface, neutralLuminance: number) {
  const luminance = new Float64Array(normals.length).fill(neutralLuminance);
  let mappedPixels: AlbedoPixels | null = null,
    mappedPole = NaN;
  let lastX = NaN,
    lastY = NaN,
    lastZ = NaN;
  let average = 1,
    surfaceAverage = neutralLuminance;
  const stats = { integrations: 0, textureProjections: 0 };
  return {
    stats,
    sample(
      light: Vector,
      poleAngle: number,
      pixels: AlbedoPixels | null,
      result: SurfacePhotometrySample = { average: 1, surfaceAverage: neutralLuminance },
    ) {
      let remapped = false;
      if (
        pixels &&
        (mappedPixels !== pixels ||
          !Number.isFinite(mappedPole) ||
          Math.abs(poleAngle - mappedPole) > 1e-4)
      ) {
        const ca = Math.cos(poleAngle),
          sa = Math.sin(poleAngle);
        let sum = 0;
        for (let i = 0; i < normals.length; i++) {
          const n = normals[i]!;
          const mx = ca * n.x - sa * n.y,
            my = sa * n.x + ca * n.y;
          const u = Math.atan2(mx, n.z) / (2 * Math.PI) + 0.5;
          const v = Math.asin(Math.max(-1, Math.min(1, my))) / Math.PI + 0.5;
          const px = Math.min(pixels.width - 1, Math.floor(u * pixels.width));
          const py = Math.min(pixels.height - 1, Math.floor((1 - v) * pixels.height));
          const offset = (py * pixels.width + px) * 4;
          const value =
            linear[pixels.data[offset]!]! * 0.2126 +
            linear[pixels.data[offset + 1]!]! * 0.7152 +
            linear[pixels.data[offset + 2]!]! * 0.0722;
          luminance[i] = value;
          sum += value;
        }
        surfaceAverage = sum / normals.length;
        mappedPixels = pixels;
        mappedPole = poleAngle;
        remapped = true;
        stats.textureProjections++;
      }
      const delta = (light.x - lastX) ** 2 + (light.y - lastY) ** 2 + (light.z - lastZ) ** 2;
      if (remapped || !Number.isFinite(delta) || delta > 1e-10) {
        if (surface === 'emissive' && !pixels) average = neutralLuminance * (1 - 0.35 / 3);
        else if (surface === 'lambert' && !pixels) {
          const alpha = Math.acos(Math.max(-1, Math.min(1, light.z)));
          average =
            ((neutralLuminance * 2) / (3 * Math.PI)) *
            (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha));
        } else {
          let sum = 0;
          for (let i = 0; i < normals.length; i++) {
            const n = normals[i]!,
              mu = Math.max(0, n.x * light.x + n.y * light.y + n.z * light.z);
            const reflectance =
              surface === 'emissive'
                ? 1 - 0.35 * (1 - n.z)
                : surface === 'lommel-seeliger'
                  ? mu / Math.max(0.025, mu + n.z)
                  : mu;
            sum += reflectance * luminance[i]!;
          }
          average = sum / normals.length;
        }
        lastX = light.x;
        lastY = light.y;
        lastZ = light.z;
        stats.integrations++;
      }
      result.average = Math.max(1e-8, average);
      result.surfaceAverage = Math.max(1e-8, surfaceAverage);
      return result;
    },
  };
}
