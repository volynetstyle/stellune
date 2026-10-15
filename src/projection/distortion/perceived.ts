/**
 * Distortion as seen by the viewer, not as measured on the screen plane.
 * The eye sits on the screen normal through the viewport center at `viewingDistancePx`.
 * For each pixel the map eye-ray -> sky-ray is differentiated; its singular values are
 * sky radians per visual radian. Their ratio is the anisotropy the viewer perceives.
 */
import { screenToCameraRay, type CameraState, type V3, type Viewport } from '../observerCamera.ts';
import { REFERENCE_VIEWING_DISTANCE_PX } from '../natural.ts';

type Pixel = { x: number; y: number };

/** Unit ray from the viewer's eye through a CSS pixel (camera-local right/up/forward). */
export function eyeRay(viewport: Viewport, p: Pixel): V3 {
  const d = viewport.viewingDistancePx ?? REFERENCE_VIEWING_DISTANCE_PX;
  const x = p.x - viewport.width / 2,
    y = viewport.height / 2 - p.y,
    n = Math.hypot(x, y, d);
  return [x / n, y / n, d / n];
}

/** Tangent-plane 2x2 representation [a b; c d] of d(ray)/d(pixel) by central differences. */
function tangentJacobian(ray: (p: Pixel) => V3, p: Pixel, h: number) {
  const n = ray(p);
  const helper: V3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1: V3 = [
    helper[1] * n[2] - helper[2] * n[1],
    helper[2] * n[0] - helper[0] * n[2],
    helper[0] * n[1] - helper[1] * n[0],
  ];
  const l = Math.hypot(...e1),
    u: V3 = [e1[0] / l, e1[1] / l, e1[2] / l];
  const v: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const column = (dx: number, dy: number) => {
    const a = ray({ x: p.x + dx * h, y: p.y + dy * h }),
      b = ray({ x: p.x - dx * h, y: p.y - dy * h });
    const d = [0, 1, 2].map((i) => (a[i]! - b[i]!) / (2 * h));
    return [
      d[0]! * u[0] + d[1]! * u[1] + d[2]! * u[2],
      d[0]! * v[0] + d[1]! * v[1] + d[2]! * v[2],
    ] as const;
  };
  const x = column(1, 0),
    y = column(0, 1);
  return [x[0], y[0], x[1], y[1]] as const;
}

function singularValues(m: readonly [number, number, number, number]) {
  const s1 = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] + m[3] * m[3],
    s2 = Math.abs(m[0] * m[3] - m[1] * m[2]);
  const root = Math.sqrt(Math.max(0, s1 * s1 - 4 * s2 * s2));
  return [Math.sqrt((s1 - root) / 2), Math.sqrt((s1 + root) / 2)] as const;
}

/** Visual radians per sky radian along the two principal directions, and on-screen pixels/rad. */
export function perceivedScales(camera: CameraState, viewport: Viewport, p: Pixel, h = 1e-3) {
  const sky = tangentJacobian((q) => screenToCameraRay(camera, viewport, q), p, h);
  const eye = tangentJacobian((q) => eyeRay(viewport, q), p, h);
  // M = Eye * Sky^-1 maps a sky displacement to a visual displacement.
  const det = sky[0] * sky[3] - sky[1] * sky[2];
  const m = [
    (eye[0] * sky[3] - eye[1] * sky[2]) / det,
    (eye[1] * sky[0] - eye[0] * sky[1]) / det,
    (eye[2] * sky[3] - eye[3] * sky[2]) / det,
    (eye[3] * sky[0] - eye[2] * sky[1]) / det,
  ] as const;
  const [skyMin, skyMax] = singularValues(sky);
  return {
    perceived: singularValues(m),
    /** On-screen pixels per sky radian (inverse of the pixel->sky singular values). */
    screen: [1 / skyMax, 1 / skyMin] as const,
  };
}
