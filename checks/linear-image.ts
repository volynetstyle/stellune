// Test-side image algebra. Values are integrated Q per pixel, never display codes or unweighted radiance.
export interface LinearImage {
  width: number;
  height: number;
  channels: number;
  q: Float64Array;
}

function valid(image: LinearImage) {
  const { width, height, channels, q } = image;
  if (
    ![width, height, channels].every((n) => Number.isSafeInteger(n) && n > 0) ||
    q.length !== width * height * channels
  )
    throw RangeError('Inconsistent image shape');
  if (!q.every((v) => Number.isFinite(v) && v >= 0)) throw RangeError('Invalid linear light');
}

// Exact integral of (1+x²+y²)^(-3/2) over a gnomonic pixel. Coordinates are relative to the optical axis.
// Only for centred rectilinear captures. Other projections require their own solid-angle integral.
export function rectilinear(
  width: number,
  height: number,
  pitch: number,
  exposure: number,
  xyzv: ArrayLike<number>,
): LinearImage {
  if (!(pitch > 0 && exposure > 0 && Number.isFinite(pitch + exposure))) throw RangeError('Invalid detector scale');
  const q = new Float64Array(xyzv.length);
  const corner = (i: number, j: number) => {
    const x = (i - width / 2) * pitch,
      y = (j - height / 2) * pitch;
    return Math.atan2(x * y, Math.sqrt(1 + x * x + y * y));
  };
  if (xyzv.length !== width * height * 4) throw RangeError('Incomplete XYZV readback');
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const omega = corner(i + 1, j + 1) - corner(i + 1, j) - corner(i, j + 1) + corner(i, j);
      if (!(omega > 0)) throw RangeError('Degenerate pixel');
      const k = (j * width + i) * 4;
      for (let c = k; c < k + 4; c++) q[c] = (xyzv[c]! * omega) / exposure;
    }
  const result = { width, height, channels: 4, q };
  valid(result);
  return result;
}

// A detector covering the same angular rectangle, with the same optics. Summing Q also works for S16.
export function reduce2(image: LinearImage): LinearImage {
  valid(image);
  const { width, height, channels, q } = image;
  if (width % 2 || height % 2) throw RangeError('Expected nested grids');
  const coarse = new Float64Array(q.length / 4);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const k = ((j >> 1) * (width / 2) + (i >> 1)) * channels;
      for (let c = 0; c < channels; c++) coarse[k + c]! += q[(j * width + i) * channels + c]!;
    }
  return { width: width / 2, height: height / 2, channels, q: coarse };
}

export function compareLinear(actual: LinearImage, reference: LinearImage, channel = 1) {
  valid(actual);
  valid(reference);
  const { width, height, channels, q } = reference;
  if (
    width !== actual.width ||
    height !== actual.height ||
    channels !== actual.channels ||
    !Number.isInteger(channel) ||
    channel < 0 ||
    channel >= channels
  )
    throw RangeError('Mismatched detector grids');
  let ax = 0,
    ay = 0,
    bx = 0,
    by = 0,
    a = 0,
    b = 0,
    delta = 0;
  for (let p = 0; p < width * height; p++) {
    const i = p * channels + channel,
      x = (p % width) + 0.5,
      y = Math.floor(p / width) + 0.5;
    const u = actual.q[i]!,
      v = q[i]!;
    a += u;
    b += v;
    ax += x * u;
    ay += y * u;
    bx += x * v;
    by += y * v;
    delta += Math.abs(u - v);
  }
  if (![ax, ay, bx, by, a, b, delta].every(Number.isFinite)) throw RangeError('Overflowed linear integral');
  // A dark control has only an absolute error. Callers must explicitly handle unavailable relative metrics.
  return {
    actual: a,
    reference: b,
    absoluteL1: delta,
    flux: b > 0 ? Math.abs(a - b) / b : null,
    l1: b > 0 ? delta / b : null,
    shift: a > 0 && b > 0 ? Math.hypot(ax / a - bx / b, ay / a - by / b) : null,
  };
}
