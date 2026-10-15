import type { Vec3 } from '../../core/units/index.ts';
import { spectralDistribution } from '../radiometry/spectrum.ts';
import type {
  AtmosphericLayer,
  AtmosphericMedium,
  Ellipsoid,
  MediumContext,
  ParticipatingMedium,
  Ray,
  Reflectance,
  SolarIllumination,
} from './types.ts';
import { add, dot, length, normalize, scale } from '../../core/math/vector.ts';
import { clamp } from '../../core/math/math.ts';
import { ellipsoidInterval, geographic } from './geometry.ts';
import { cloudOpticalDepth } from './fields.ts';
import { solarDiscDirections } from './illumination.ts';

export function phaseFunction(
  kind: AtmosphericLayer['phase'],
  cosine: number,
  asymmetry: number,
): number {
  const c = clamp(cosine, -1, 1);
  return kind === 'rayleigh'
    ? (3 * (1 + c * c)) / (16 * Math.PI)
    : (1 - asymmetry ** 2) / (4 * Math.PI * (1 + asymmetry ** 2 - 2 * asymmetry * c) ** 1.5);
}
export function layerDensity(layer: AtmosphericLayer, altitude: number): number {
  if (altitude < layer.baseAltitudeMeters || altitude > layer.topAltitudeMeters) return 0;
  const normalization =
    layer.scaleHeightMeters *
    -Math.expm1(-(layer.topAltitudeMeters - layer.baseAltitudeMeters) / layer.scaleHeightMeters);
  return Math.exp(-(altitude - layer.baseAltitudeMeters) / layer.scaleHeightMeters) / normalization;
}

/** Plane-parallel discrete ordinates source iteration, returning diffuse radiance per incident irradiance.
 * Azimuth-averaged HG/Rayleigh scattering, vacuum boundaries, arbitrary optical thickness.
 * Spherical direct/view paths remain in createMedium. This is an explicit local closure, not a 3D RTE claim.
 */
export function solveMultipleScattering(
  opticalDepth: number,
  albedo: number,
  asymmetry: number,
  solarCosine: number,
  orders: number,
  cells = 24,
  directions = 8,
): readonly number[] {
  if (
    ![opticalDepth, albedo, asymmetry, solarCosine].every(Number.isFinite) ||
    opticalDepth < 0 ||
    albedo < 0 ||
    albedo > 1 ||
    Math.abs(asymmetry) >= 1 ||
    Math.abs(solarCosine) > 1 ||
    !Number.isInteger(orders) ||
    orders < 0 ||
    !Number.isInteger(cells) ||
    cells < 2 ||
    !Number.isInteger(directions) ||
    directions < 2 ||
    directions % 2
  )
    throw new RangeError('Invalid discrete ordinate problem.');
  if (opticalDepth === 0 || solarCosine <= 0 || orders === 0) return Array<number>(cells).fill(0);
  const mu = Array.from({ length: directions }, (_, i) => -1 + (2 * (i + 0.5)) / directions),
    dt = opticalDepth / cells;
  const phase = (a: number, b: number) => {
    let sum = 0;
    for (let p = 0; p < 8; p++)
      sum +=
        phaseFunction(
          'henyey-greenstein',
          a * b + Math.sqrt((1 - a * a) * (1 - b * b)) * Math.cos((2 * Math.PI * (p + 0.5)) / 8),
          asymmetry,
        ) / 8;
    return sum;
  };
  const kernel = mu.map((a) => mu.map((b) => (phase(a, b) * 4 * Math.PI) / directions));
  const direct = mu.map((a) => phase(a, -solarCosine));
  let previous = Array<number>(cells * directions).fill(0);
  const diffuse = Array<number>(cells).fill(0);
  for (let order = 0; order <= orders; order++) {
    const next = Array<number>(cells * directions).fill(0);
    for (let angle = 0; angle < directions; angle++) {
      const direction = mu[angle]!,
        transmission = Math.exp(-dt / Math.abs(direction));
      let intensity = 0;
      for (
        let cell = direction > 0 ? cells - 1 : 0;
        cell >= 0 && cell < cells;
        cell += direction > 0 ? -1 : 1
      ) {
        let source = 0;
        if (order === 0)
          source = albedo * direct[angle]! * Math.exp((-(cell + 0.5) * dt) / solarCosine);
        else
          for (let incoming = 0; incoming < directions; incoming++)
            source += albedo * kernel[angle]![incoming]! * previous[cell * directions + incoming]!;
        const midpoint =
          intensity * Math.sqrt(transmission) + source * (1 - Math.sqrt(transmission));
        next[cell * directions + angle] = midpoint;
        intensity = intensity * transmission + source * (1 - transmission);
      }
    }
    if (order > 0)
      for (let cell = 0; cell < cells; cell++)
        for (let angle = 0; angle < directions; angle++)
          diffuse[cell]! += next[cell * directions + angle]! / directions;
    previous = next;
  }
  return diffuse;
}
export interface CompiledMedium extends ParticipatingMedium {
  interval(ray: Ray): readonly [number, number] | null;
  coefficients(
    point: Vec3,
    epoch: number,
  ): { extinction: number[]; scattering: number[]; phase: number[] };
}
export function createMedium(
  shape: Ellipsoid,
  atmosphere: AtmosphericMedium,
  steps = 24,
): CompiledMedium {
  if (
    !Number.isInteger(steps) ||
    steps < 1 ||
    !Number.isInteger(atmosphere.scatteringOrders) ||
    atmosphere.scatteringOrders < 0
  )
    throw new RangeError('Invalid medium integration options.');
  for (const layer of atmosphere.layers)
    if (
      !(
        layer.topAltitudeMeters > layer.baseAltitudeMeters &&
        layer.baseAltitudeMeters >= 0 &&
        layer.scaleHeightMeters > 0 &&
        Math.abs(layer.asymmetry) < 1
      ) ||
      layer.opticalDepth.values.some((v) => v < 0) ||
      layer.singleScatteringAlbedo.values.some((v) => v < 0 || v > 1)
    )
      throw new RangeError('Invalid atmospheric layer.');
  const radii = shape.radiiMeters,
    top = Math.max(0, ...atmosphere.layers.map((v) => v.topAltitudeMeters));
  const outer: Ellipsoid = { radiiMeters: [radii[0] + top, radii[1] + top, radii[2] + top] };
  const multipleCache = new Map<string, readonly number[]>();
  function altitude(point: Vec3) {
    const radius = length(point),
      n = normalize(point);
    return (
      radius - 1 / Math.sqrt((n.x / radii[0]) ** 2 + (n.y / radii[1]) ** 2 + (n.z / radii[2]) ** 2)
    );
  }
  function coefficients(point: Vec3, epoch: number) {
    const extinction = Array<number>(12).fill(0),
      scattering = Array<number>(12).fill(0),
      phase = Array<number>(12).fill(0),
      h = altitude(point),
      coordinates = geographic(point);
    for (const layer of atmosphere.layers) {
      const density =
        layerDensity(layer, h) *
        (layer.state ? cloudOpticalDepth(layer.state, epoch, coordinates) : 1);
      for (let b = 0; b < 12; b++) {
        const e = layer.opticalDepth.values[b]! * density,
          s = e * layer.singleScatteringAlbedo.values[b]!;
        extinction[b]! += e;
        scattering[b]! += s;
        phase[b]! += s * layer.asymmetry;
      }
    }
    for (let b = 0; b < 12; b++) phase[b] = scattering[b]! > 0 ? phase[b]! / scattering[b]! : 0;
    return { extinction, scattering, phase };
  }
  function integrate(ray: Ray, epoch: number): Reflectance {
    const interval = ellipsoidInterval(outer, ray),
      tau = Array<number>(12).fill(0);
    if (interval) {
      const ds = (interval[1] - interval[0]) / steps;
      for (let i = 0; i < steps; i++) {
        const point = add(ray.origin, scale(ray.direction, interval[0] + (i + 0.5) * ds)),
          c = coefficients(point, epoch);
        for (let b = 0; b < 12; b++) tau[b]! += c.extinction[b]! * ds;
      }
    }
    return spectralDistribution(
      '1',
      tau.map((v) => Math.exp(-v)),
    );
  }
  function scattering(ctx: MediumContext) {
    const radiance = Array<number>(12).fill(0),
      throughput = Array<number>(12).fill(1),
      interval = ellipsoidInterval(outer, ctx.ray);
    if (!interval) return spectralDistribution('W m^-2 sr^-1 nm^-1', radiance);
    const ds = (interval[1] - interval[0]) / steps;
    for (let i = 0; i < steps; i++) {
      const point = add(ctx.ray.origin, scale(ctx.ray.direction, interval[0] + (i + 0.5) * ds)),
        c = coefficients(point, ctx.epoch.julianDay),
        direct = Array<number>(12).fill(0);
      for (const sun of solarDiscDirections(ctx.illumination, point)) {
        const sunRay: Ray = { origin: add(point, scale(sun, 0.01)), direction: sun };
        const blocked = ellipsoidInterval(shape, sunRay);
        if (blocked && blocked[1] > 0.01) continue;
        const t = integrate(sunRay, ctx.epoch.julianDay),
          cosine = dot(sun, ctx.ray.direction);
        const h = altitude(point),
          coordinates = geographic(point);
        for (const layer of atmosphere.layers) {
          const density =
            layerDensity(layer, h) *
            (layer.state ? cloudOpticalDepth(layer.state, ctx.epoch.julianDay, coordinates) : 1);
          for (let b = 0; b < 12; b++)
            direct[b]! +=
              (layer.opticalDepth.values[b]! *
                density *
                layer.singleScatteringAlbedo.values[b]! *
                phaseFunction(layer.phase, cosine, layer.asymmetry) *
                t.values[b]!) /
              ctx.illumination.samples;
        }
      }
      const sunCosine = dot(normalize(point), normalize(ctx.illumination.center)),
        h = altitude(point);
      for (let b = 0; b < 12; b++) {
        let multipleSource = 0;
        if (atmosphere.scatteringOrders > 0 && sunCosine > 0)
          for (const layer of atmosphere.layers) {
            const density = layerDensity(layer, h);
            if (!density) continue;
            const mu = Math.max(0.05, Math.round(sunCosine * 10) / 10),
              tau = layer.opticalDepth.values[b]!,
              albedo = layer.singleScatteringAlbedo.values[b]!,
              key = `${tau}:${albedo}:${layer.asymmetry}:${mu}`;
            let solution = multipleCache.get(key);
            if (!solution) {
              solution = solveMultipleScattering(
                tau,
                albedo,
                layer.asymmetry,
                mu,
                atmosphere.scatteringOrders,
              );
              if (multipleCache.size > 2048) multipleCache.clear();
              multipleCache.set(key, solution);
            }
            const fraction =
              (Math.exp(-(h - layer.baseAltitudeMeters) / layer.scaleHeightMeters) -
                Math.exp(
                  -(layer.topAltitudeMeters - layer.baseAltitudeMeters) / layer.scaleHeightMeters,
                )) /
              -Math.expm1(
                -(layer.topAltitudeMeters - layer.baseAltitudeMeters) / layer.scaleHeightMeters,
              );
            multipleSource +=
              tau *
              density *
              albedo *
              solution[
                Math.min(solution.length - 1, Math.max(0, Math.floor(fraction * solution.length)))
              ]!;
          }
        const extinction = c.extinction[b]!,
          integral = extinction === 0 ? ds : -Math.expm1(-extinction * ds) / extinction;
        radiance[b]! +=
          throughput[b]! *
          (direct[b]! + multipleSource) *
          ctx.illumination.spectralIrradiance.values[b]! *
          integral;
        throughput[b]! *= Math.exp(-extinction * ds);
      }
    }
    return spectralDistribution('W m^-2 sr^-1 nm^-1', radiance);
  }
  return {
    interval: (ray) => ellipsoidInterval(outer, ray),
    coefficients,
    transmittance: (ray, epoch) => integrate(ray, epoch.julianDay),
    scattering,
  };
}
/** Ring optical depth is measured normal to the ring plane. Thickness bounds grazing paths. */
export function ringOpticalDepth(
  profile: readonly { radiusMeters: number; normalOpticalDepth: number }[],
  radius: number,
): number {
  if (
    !profile.length ||
    radius < profile[0]!.radiusMeters ||
    radius > profile[profile.length - 1]!.radiusMeters
  )
    return 0;
  const index = profile.findIndex((v) => v.radiusMeters >= radius);
  if (index <= 0) return profile[0]!.normalOpticalDepth;
  const a = profile[index - 1]!,
    b = profile[index]!,
    t = (radius - a.radiusMeters) / (b.radiusMeters - a.radiusMeters);
  return a.normalOpticalDepth * (1 - t) + b.normalOpticalDepth * t;
}
export function ringTransmission(normalDepth: number, cosine: number): number {
  if (
    !Number.isFinite(normalDepth) ||
    normalDepth < 0 ||
    !Number.isFinite(cosine) ||
    Math.abs(cosine) > 1
  )
    throw new RangeError('Invalid ring optical depth or direction cosine.');
  return normalDepth === 0
    ? 1
    : Math.abs(cosine) === 0
      ? 0
      : Math.exp(-normalDepth / Math.abs(cosine));
}
export function directMediumTransmission(
  medium: ParticipatingMedium | undefined,
  point: Vec3,
  direction: Vec3,
  epoch: MediumContext['epoch'],
): readonly number[] {
  return medium
    ? medium.transmittance({ origin: add(point, scale(direction, 0.01)), direction }, epoch).values
    : Array<number>(12).fill(1);
}
export function illuminationAt(light: SolarIllumination, point: Vec3): number {
  const distance = length(add(light.center, scale(point, -1)));
  return length(light.center) ** 2 / distance ** 2;
}
