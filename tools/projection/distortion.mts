import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  CertifiedProjectionFloat64,
  CERTIFIED_RADIAL,
  CERTIFIED_NONRADIAL,
  inverseRadial,
  type ProjectionParameters,
  type Vec3,
} from '../../src/projection/certificates/certified.ts';
import { angularPlaneScale } from '../../src/projection/models.ts';
import { projectionDifferential } from '../../src/projection/distortion/differential.ts';
import { projectPath } from '../lib/project.ts';

type Normalization = 'vertical-fov' | 'circular-fov';
type Kind = 'stereographic' | 'certified';
const width = 1200,
  height = 800,
  aspect = width / height,
  diagonal = Math.hypot(aspect, 1);
const radius = (height * diagonal) / 2;
const gridWidth = 181,
  gridHeight = 121;
const fovs = [120, 150, 170];
const a = CERTIFIED_RADIAL,
  e = CERTIFIED_NONRADIAL;

function parameters(fov: number, kind: Kind, mode: Normalization): ProjectionParameters {
  return {
    halfFovTan:
      mode === 'circular-fov'
        ? Math.tan((fov * Math.PI) / 720)
        : (angularPlaneScale((fov * Math.PI) / 180, kind, aspect) * diagonal) / 2,
    radius,
    radialParameter: kind === 'certified' ? a : 0,
    nonradialParameter: kind === 'certified' ? e : 0,
    inverseSteps: 40,
  };
}

function aperture(p: ProjectionParameters) {
  const axis = (extent: number) =>
    (4 * Math.atan(p.halfFovTan * inverseRadial(extent / radius, p.radialParameter)) * 180) /
    Math.PI;
  return {
    horizontalDegrees: axis(width / 2),
    verticalDegrees: axis(height / 2),
    circularDegrees: (4 * Math.atan(p.halfFovTan) * 180) / Math.PI,
  };
}

function stats(values: (number | null)[]) {
  const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  return { min: sorted[0], max: sorted.at(-1), median: sorted[Math.floor(sorted.length / 2)] };
}

function frame(fov: number, mode: Normalization) {
  const stereo = parameters(fov, 'stereographic', mode),
    synthesized = parameters(fov, 'certified', mode);
  const projectors = [
    new CertifiedProjectionFloat64(stereo),
    new CertifiedProjectionFloat64(synthesized),
  ];
  const radialOnly = new CertifiedProjectionFloat64({ ...synthesized, nonradialParameter: 0 });
  const fields: Record<string, (number | null)[]> = Object.fromEntries(
    [
      'stereoMin',
      'stereoMax',
      'synthMin',
      'synthMax',
      'stereoK',
      'synthK',
      'stereoArea',
      'synthArea',
      'minChangePct',
      'maxChangePct',
      'areaChangePct',
      'displacementPixels',
      'synthDeterminant',
      'nonradialDisplacementPixels',
    ].map((name) => [name, []]),
  );
  const ownFields: Record<string, number[]> = {
    sigmaMin: [],
    sigmaMax: [],
    anisotropy: [],
    determinant: [],
  };
  const spanX = mode === 'vertical-fov' ? width / 2 : radius;
  const spanY = mode === 'vertical-fov' ? height / 2 : radius;
  let baselineSamples = 0,
    synthesizedSamples = 0,
    common = 0,
    synthesizedInStereo = 0;
  let maxJacobianRelativeError = 0,
    minAllDiskDeterminant = Infinity;
  function inViewport(pixel: readonly [number, number]) {
    return mode === 'circular-fov'
      ? Math.hypot(...pixel) <= radius * (1 + 1e-12)
      : Math.abs(pixel[0]) <= width / 2 + 1e-8 && Math.abs(pixel[1]) <= height / 2 + 1e-8;
  }
  for (let j = 0; j < gridHeight; j++) {
    for (let i = 0; i < gridWidth; i++) {
      const pixel = [
        ((i / (gridWidth - 1)) * 2 - 1) * spanX,
        (1 - (j / (gridHeight - 1)) * 2) * spanY,
      ] as const;
      const ray = projectors[0]!.unproject(pixel);
      const otherRay = projectors[1]!.unproject(pixel);
      if (otherRay) {
        synthesizedSamples++;
        const own = projectionDifferential(otherRay, synthesized)!;
        ownFields.sigmaMin!.push(own.sigmaMin);
        ownFields.sigmaMax!.push(own.sigmaMax);
        ownFields.anisotropy!.push(own.anisotropy);
        ownFields.determinant!.push(own.determinant);
        const back = projectors[0]!.project(otherRay);
        if (back && inViewport(back)) synthesizedInStereo++;
      }
      let values: Record<string, number> | undefined;
      if (ray) {
        baselineSamples++;
        const s = projectionDifferential(ray, stereo)!;
        const c = projectionDifferential(ray, synthesized);
        if (c && inViewport(c.pixel)) {
          common++;
          minAllDiskDeterminant = Math.min(minAllDiskDeterminant, c.determinant);
          values = {
            stereoMin: s.sigmaMin,
            stereoMax: s.sigmaMax,
            synthMin: c.sigmaMin,
            synthMax: c.sigmaMax,
            stereoK: s.anisotropy,
            synthK: c.anisotropy,
            stereoArea: s.area,
            synthArea: c.area,
            minChangePct: 100 * (c.sigmaMin / s.sigmaMin - 1),
            maxChangePct: 100 * (c.sigmaMax / s.sigmaMax - 1),
            areaChangePct: 100 * (c.area / s.area - 1),
            displacementPixels: Math.hypot(c.pixel[0] - s.pixel[0], c.pixel[1] - s.pixel[1]),
            synthDeterminant: c.determinant,
            nonradialDisplacementPixels: Math.abs(c.pixel[0] - radialOnly.project(ray)![0]),
          };
          // Sparse independent geodesic central differences; omit the disk boundary.
          if (i % 15 === 0 && j % 15 === 0 && Math.hypot(...c.pixel) < radius * 0.99) {
            const step = 1e-6;
            for (const [p, analytic] of [
              [stereo, s],
              [synthesized, c],
            ] as const) {
              const projector = new CertifiedProjectionFloat64(p);
              for (let k = 0; k < 2; k++) {
                const v = analytic.tangent[k]!;
                const offset = (sign: number) =>
                  ray.map(
                    (n, axis) => n * Math.cos(step) + sign * v[axis]! * Math.sin(step),
                  ) as unknown as Vec3;
                const plus = projector.project(offset(1)),
                  minus = projector.project(offset(-1));
                if (!plus || !minus) continue;
                for (let row = 0; row < 2; row++)
                  maxJacobianRelativeError = Math.max(
                    maxJacobianRelativeError,
                    Math.abs(
                      (plus[row]! - minus[row]!) / (2 * step) - analytic.jacobian[row * 2 + k]!,
                    ) / analytic.sigmaMax,
                  );
              }
            }
          }
        }
      }
      for (const [name, field] of Object.entries(fields)) field.push(values?.[name] ?? null);
    }
  }
  const center = [
    projectionDifferential([0, 0, 1], stereo)!,
    projectionDifferential([0, 0, 1], synthesized)!,
  ];
  return {
    mode,
    fovDegrees: fov,
    grid: {
      width: gridWidth,
      height: gridHeight,
      xExtentPixels: [-spanX, spanX],
      yExtentPixels: [-spanY, spanY],
    },
    aperture: { stereo: aperture(stereo), synthesized: aperture(synthesized) },
    center: {
      stereoScale: center[0]!.sigmaMin,
      synthesizedScale: center[1]!.sigmaMin,
      scaleChangePct: 100 * (center[1]!.sigmaMin / center[0]!.sigmaMin - 1),
    },
    summary: Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, stats(field)]),
    ),
    synthesizedOwnViewportSummary: Object.fromEntries(
      Object.entries(ownFields).map(([name, field]) => [name, stats(field)]),
    ),
    coverage: {
      baselineSamples,
      synthesizedSamples,
      commonSamples: common,
      stereoSamplesVisibleInBothPct: (100 * common) / baselineSamples,
      synthesizedSamplesVisibleInStereoPct: (100 * synthesizedInStereo) / synthesizedSamples,
    },
    checks: { maxJacobianRelativeError, minimumSampledSignedDeterminant: minAllDiskDeterminant },
    fields,
  };
}

const frames = (['vertical-fov', 'circular-fov'] as const).flatMap((mode) =>
  fovs.map((fov) => frame(fov, mode)),
);
const invariance = Object.fromEntries(
  (['vertical-fov', 'circular-fov'] as const).map((mode) => {
    const group = frames.filter((f) => f.mode === mode);
    let maxRelativeMapChange = 0;
    for (const name of ['minChangePct', 'maxChangePct', 'areaChangePct', 'synthK'])
      for (const f of group.slice(1))
        f.fields[name]!.forEach((v, i) => {
          const baseline = group[0]!.fields[name]![i];
          if (v !== null && baseline !== null && baseline !== undefined)
            maxRelativeMapChange = Math.max(maxRelativeMapChange, Math.abs(v - baseline));
        });
    return [mode, { maxRelativeMapChange }];
  }),
);
const report = {
  schema: 'stellune.projection.distortion.v1',
  viewport: { width, height },
  pose: { cameraLocalForward: '+Z', rollDegrees: 0 },
  radialParameter: a,
  nonradialParameter: e,
  sampling:
    'Uniform stereographic screen grid; every comparison uses the same spherical ray. Statistics are not solid-angle-weighted.',
  units: {
    singularValues: 'pixels/radian',
    area: 'pixels^2/steradian',
    determinant: 'signed pixels^2/steradian',
  },
  exactRealAnisotropyUpperBound: ((1 + 10 * e) / (1 - 10 * e)) * ((1 + a) / (1 - 2 * a)),
  exactRealNonradialDisplacementUpperBoundPixels: (radius * e) / 8,
  limitations: [
    'Sampled Number arithmetic is not a global injectivity or floating-point certificate.',
    'Matched vertical FOV does not imply an identical viewport footprint.',
    'Circular-FOV control uses the full mathematical disk; its boundary Jacobian is one-sided.',
    'This experiment does not measure GPU performance or a perceptual benefit.',
  ],
  invariance,
  frames,
};
const outArg = process.argv.indexOf('--out');
const output =
  outArg < 0
    ? projectPath('artifacts/projection-distortion')
    : resolve(process.argv[outArg + 1] ?? 'artifacts/projection-distortion');
await mkdir(output, { recursive: true });
await writeFile(resolve(output, 'report.json'), JSON.stringify(report));
await writeFile(
  resolve(output, 'summary.json'),
  JSON.stringify(
    { ...report, frames: frames.map(({ fields: _fields, ...rest }) => rest) },
    null,
    2,
  ) + '\n',
);
console.log(
  JSON.stringify(
    {
      output,
      invariance,
      frames: frames.map((f) => ({
        mode: f.mode,
        fov: f.fovDegrees,
        aperture: f.aperture,
        center: f.center,
        minScaleChange: f.summary.minChangePct,
        maxScaleChange: f.summary.maxChangePct,
        commonMaxK: f.summary.synthK?.max,
        fullViewportMaxK: f.synthesizedOwnViewportSummary.anisotropy?.max,
        checks: f.checks,
      })),
    },
    null,
    2,
  ),
);
