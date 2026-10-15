/**
 * Viewer-side distortion study: what the eye sees, not what the screen plane measures.
 * Usage: node --experimental-strip-types tools/projection/perception.mts [--out <dir>]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_CAMERA,
  DEG,
  viewportViewer,
  type CameraState,
  type ProjectionKind,
  type Viewport,
} from '../../src/projection/observerCamera.ts';
import { perceivedScales } from '../../src/projection/distortion/perceived.ts';

const outIndex = process.argv.indexOf('--out');
const out = outIndex > 0 ? process.argv[outIndex + 1]! : 'artifacts/projection-perception';

const devices: { name: string; viewport: Viewport }[] = [
  { name: 'desktop 1200x800, CSS reference distance', viewport: { width: 1200, height: 800 } },
  { name: 'phone 390x844, CSS reference distance', viewport: { width: 390, height: 844 } },
];
const kinds: ProjectionKind[] = ['perspective', 'stereographic', 'certified', 'natural'];
const fovs = [30, 60, 90, 120, 185];

interface Row {
  device: string;
  projection: ProjectionKind;
  fovDeg: number;
  /** Max over the viewport of perceived sigmaMax/sigmaMin. */
  perceivedK: number;
  /** Max/min perceived principal scale over the viewport. */
  perceivedScaleRange: number;
  /** Visual radians per sky radian at the center: 1 is life size. */
  centralMagnification: number;
  /** Max on-screen sigmaMax/sigmaMin, the conventional screen-plane metric. */
  screenK: number;
}

const rows: Row[] = [];
for (const { name, viewport } of devices) {
  const screenAngle =
    (2 * Math.atan(Math.min(1, viewport.width / viewport.height) / viewportViewer(viewport))) / DEG;
  for (const fovDeg of [Math.round(screenAngle * 100) / 100, ...fovs]) {
    for (const projection of kinds) {
      if (projection === 'perspective' && fovDeg > 120) continue;
      const camera: CameraState = { ...DEFAULT_CAMERA, projection, fovRad: fovDeg * DEG };
      let perceivedK = 1,
        screenK = 1,
        lo = Infinity,
        hi = 0;
      const nx = 49,
        ny = 33;
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const p = {
            x: 0.5 + (i * (viewport.width - 1)) / (nx - 1),
            y: 0.5 + (j * (viewport.height - 1)) / (ny - 1),
          };
          const { perceived, screen } = perceivedScales(camera, viewport, p);
          perceivedK = Math.max(perceivedK, perceived[1] / perceived[0]);
          screenK = Math.max(screenK, screen[1] / screen[0]);
          lo = Math.min(lo, perceived[0]);
          hi = Math.max(hi, perceived[1]);
        }
      const center = perceivedScales(camera, viewport, {
        x: viewport.width / 2,
        y: viewport.height / 2,
      }).perceived;
      rows.push({
        device: name,
        projection,
        fovDeg,
        perceivedK,
        perceivedScaleRange: hi / lo,
        centralMagnification: Math.sqrt(center[0] * center[1]),
        screenK,
      });
    }
  }
}

mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, 'perception.json'),
  JSON.stringify(
    {
      generated: new Date().toISOString(),
      note: 'Eye on the screen normal through the viewport center. FOV is the shorter-axis angle. Grid 49x33, not solid-angle weighted.',
      rows,
    },
    null,
    2,
  ),
);
const f = (v: number) => v.toFixed(3);
const lines = [
  '| Device | FOV | Projection | perceived K | perceived S | central M | screen K |',
  '|---|---:|---|---:|---:|---:|---:|',
];
for (const r of rows)
  lines.push(
    `| ${r.device} | ${r.fovDeg}° | ${r.projection} | ${f(r.perceivedK)} | ${f(r.perceivedScaleRange)} | ${f(r.centralMagnification)} | ${f(r.screenK)} |`,
  );
writeFileSync(join(out, 'perception.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
