/** Angular directions use camera coordinates: right, up, forward (-Z). */
export type ProjectionMode = "human-wide" | "true-scale" | "survey";
export interface DisplayCalibration {
  /** CSS pixels per physical millimetre; independent of devicePixelRatio. */
  pixelsPerMm: number;
  eyeDistanceMm: number;
  eyeOffsetXMm: number;
  eyeOffsetYMm: number;
  calibrated: boolean;
}
export const DEFAULT_CALIBRATION: DisplayCalibration = {
  pixelsPerMm: 96 / 25.4, eyeDistanceMm: 600,
  eyeOffsetXMm: 0, eyeOffsetYMm: 0, calibrated: false,
};
export interface AngularProjection {
  mode: ProjectionMode;
  halfWidth: number;
  halfHeight: number;
  distance: number;
  eyeX: number;
  eyeY: number;
  exactRadius: number;
}
export interface Direction { x: number; y: number; z: number }
const DEG = Math.PI / 180;

export function validCalibration(value: DisplayCalibration): boolean {
  return typeof value.calibrated === "boolean" &&
    Number.isFinite(value.pixelsPerMm) && value.pixelsPerMm >= 0.1 && value.pixelsPerMm <= 100 &&
    Number.isFinite(value.eyeDistanceMm) && value.eyeDistanceMm >= 50 && value.eyeDistanceMm <= 5000 &&
    Number.isFinite(value.eyeOffsetXMm) && Math.abs(value.eyeOffsetXMm) <= 1000 &&
    Number.isFinite(value.eyeOffsetYMm) && Math.abs(value.eyeOffsetYMm) <= 1000;
}

export function createAngularProjection(width: number, height: number, calibration: DisplayCalibration,
  mode: ProjectionMode = "human-wide"): AngularProjection {
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)) || !validCalibration(calibration))
    throw new RangeError("Invalid display geometry.");
  const halfWidth = width / (2 * calibration.pixelsPerMm);
  const halfHeight = height / (2 * calibration.pixelsPerMm);
  // Keep the normal fixation inside the display; unusual head poses reduce the exact zone.
  const eyeX = Math.max(-halfWidth * .95, Math.min(halfWidth * .95, calibration.eyeOffsetXMm));
  const eyeY = Math.max(-halfHeight * .95, Math.min(halfHeight * .95, calibration.eyeOffsetYMm));
  const distance = calibration.eyeDistanceMm;
  const available = Math.atan(Math.min(halfWidth - Math.abs(eyeX), halfHeight - Math.abs(eyeY)) / distance);
  return { mode, halfWidth, halfHeight, distance, eyeX, eyeY,
    exactRadius: Math.min(8 * DEG, available * .8) };
}

/** Engineering visual-field mask: 190° horizontal, 60° up and 75° down.
 * Elliptical polar boundary avoids treating human peripheral vision as a circle.
 */
export function fieldBoundary(phi: number): number {
  return 1 / Math.hypot(Math.cos(phi) / (95 * DEG), Math.sin(phi) / ((Math.sin(phi) >= 0 ? 60 : 75) * DEG));
}
export function displayBoundary(phi: number, p: AngularProjection): number {
  const c = Math.cos(phi), s = Math.sin(phi);
  const rx = Math.abs(c) < 1e-14 ? Infinity : (p.halfWidth - Math.sign(c) * p.eyeX) / Math.abs(c);
  const ry = Math.abs(s) < 1e-14 ? Infinity : (p.halfHeight - Math.sign(s) * p.eyeY) / Math.abs(s);
  return Math.atan(Math.min(rx, ry) / p.distance);
}
export function compressAngle(theta: number, exact: number, maximum: number, edge: number): number {
  if (theta <= exact) return theta;
  const a = 1 / (edge - exact) - 1 / (maximum - exact);
  const x = theta - exact;
  return exact + x / (1 + a * x);
}
export function expandAngle(rho: number, exact: number, maximum: number, edge: number): number {
  if (rho <= exact) return rho;
  const a = 1 / (edge - exact) - 1 / (maximum - exact);
  const y = rho - exact;
  return exact + y / (1 - a * y);
}

export function projectDirection(d: Direction, p: AngularProjection): { x: number; y: number; visible: boolean; eccentricity: number } {
  const theta = Math.atan2(Math.hypot(d.x, d.y), -d.z);
  const phi = Math.atan2(d.y, d.x);
  const edge = displayBoundary(phi, p);
  const maximum = p.mode === "survey" ? 100 * DEG : Math.max(fieldBoundary(phi),edge);
  const rho = p.mode === "human-wide" ? compressAngle(theta, p.exactRadius, maximum, edge)
    : p.mode === "survey" ? theta / maximum * edge : theta;
  const radius = p.distance * Math.tan(rho);
  const x = (p.eyeX + radius * Math.cos(phi)) / p.halfWidth;
  const y = (p.eyeY + radius * Math.sin(phi)) / p.halfHeight;
  return { x, y, eccentricity: theta, visible: rho < Math.PI / 2 &&
    (p.mode === "true-scale" || theta <= maximum + 1e-12) && Math.abs(x) <= 1 + 1e-12 && Math.abs(y) <= 1 + 1e-12 };
}
export function unprojectDirection(x: number, y: number, p: AngularProjection): Direction {
  const sx = x * p.halfWidth - p.eyeX, sy = y * p.halfHeight - p.eyeY;
  const rho = Math.atan2(Math.hypot(sx, sy), p.distance);
  const phi = Math.atan2(sy, sx);
  const edge = displayBoundary(phi, p);
  const maximum = p.mode === "survey" ? 100 * DEG : Math.max(fieldBoundary(phi),edge);
  const theta = p.mode === "human-wide" ? expandAngle(rho, p.exactRadius, maximum, edge)
    : p.mode === "survey" ? rho / edge * maximum : rho;
  return { x: Math.sin(theta) * Math.cos(phi), y: Math.sin(theta) * Math.sin(phi), z: -Math.cos(theta) };
}

/** Local angular tangent basis -> NDC differential. Includes azimuth-dependent warp. */
export function projectionJacobian(d: Direction, p: AngularProjection): [number, number, number, number] {
  const n = Math.hypot(d.x, d.y, d.z);
  const v = { x: d.x / n, y: d.y / n, z: d.z / n };
  const r = Math.hypot(v.x, v.z);
  const a = r > 1e-8 ? { x: -v.z / r, y: 0, z: v.x / r } : { x: 1, y: 0, z: 0 };
  const b = { x: v.y * a.z, y: v.z * a.x - v.x * a.z, z: -v.y * a.x };
  const epsilon = 1e-5;
  const derivative = (t: Direction) => {
    const lo = projectDirection({ x: v.x - epsilon*t.x, y: v.y - epsilon*t.y, z: v.z - epsilon*t.z }, p);
    const hi = projectDirection({ x: v.x + epsilon*t.x, y: v.y + epsilon*t.y, z: v.z + epsilon*t.z }, p);
    return [(hi.x-lo.x)/(2*epsilon), (hi.y-lo.y)/(2*epsilon)];
  };
  const da = derivative(a), db = derivative(b);
  return [da[0]!, db[0]!, da[1]!, db[1]!];
}
