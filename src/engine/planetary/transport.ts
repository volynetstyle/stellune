import { spectralDistribution } from '../observation/spectrum.ts';
import type { Vec3, TimeInstant } from '../observation/units.ts';
import type {
  Intersectable,
  PlanetAsset,
  RadianceMaterial,
  Ray,
  SolarIllumination,
  SpectralRadiance,
} from './types.ts';
import { add, dot, length, normalize, scale, sub } from '../../shared/vector.ts';
import { createShape } from './geometry.ts';
import { createMaterial } from './brdf.ts';
import { createMedium, directMediumTransmission, illuminationAt } from './media.ts';
import { createRingMedium, ringIntersection, ringRayDepth } from './rings.ts';
import { solarDiscDirections } from './illumination.ts';
import { validatePlanet } from './validation.ts';
import { planetExtentMeters } from './detail.ts';

export interface RadiantObject {
  readonly geometry: Intersectable;
  readonly material?: RadianceMaterial;
}
export interface PhysicalScene {
  readonly objects: readonly RadiantObject[];
  readonly background?: SpectralRadiance;
  readonly opaque: readonly Intersectable[];
}
/** Pure surface integrator. No body identifiers or display colours enter transport. */
export function surfaceRadiance(
  scene: PhysicalScene,
  ray: Ray,
  light: SolarIllumination,
  epoch: TimeInstant<'TDB'>,
): { radiance: SpectralRadiance; distance: number } {
  let distance = ray.maximum ?? Infinity,
    hit: ReturnType<Intersectable['intersect']> = null,
    material: RadianceMaterial | undefined;
  for (const object of scene.objects) {
    const candidate = object.geometry.intersect({ ...ray, maximum: distance });
    if (candidate && candidate.distance <= distance) {
      distance = candidate.distance;
      hit = candidate;
      material = object.material;
    }
  }
  if (!hit)
    return {
      radiance:
        scene.background ?? spectralDistribution('W m^-2 sr^-1 nm^-1', Array<number>(12).fill(0)),
      distance,
    };
  const values = Array<number>(12).fill(0);
  if (material)
    for (const incoming of solarDiscDirections(light, hit.point)) {
      const cosine = Math.max(0, dot(hit.normal, incoming));
      if (cosine === 0) continue;
      const shadow: Ray = {
        origin: add(hit.point, scale(hit.normal, 0.05)),
        direction: incoming,
        maximum: length(sub(light.center, hit.point)) - light.radiusMeters,
      };
      if (scene.opaque.some((geometry) => geometry.intersect(shadow))) continue;
      const brdf = material.evaluate({
        intersection: hit,
        incoming,
        outgoing: scale(ray.direction, -1),
        epoch,
        spectralIrradiance: light.spectralIrradiance,
      });
      for (let b = 0; b < 12; b++)
        values[b]! += (brdf.values[b]! * illuminationAt(light, hit.point)) / light.samples;
    }
  return { radiance: spectralDistribution('W m^-2 sr^-1 nm^-1', values), distance };
}
export interface CompiledPlanet {
  readonly asset: PlanetAsset;
  readonly extentMeters: number;
  trace(
    ray: Ray,
    light: SolarIllumination,
    epoch: TimeInstant<'TDB'>,
    blockers?: readonly Intersectable[],
  ): { radiance: SpectralRadiance; opacity: number };
}
export function compilePlanet(
  asset: PlanetAsset,
  options: { mediumSteps?: number; useHeight?: boolean } = {},
): CompiledPlanet {
  validatePlanet(asset);
  const shape = createShape(
      asset.shape.referenceEllipsoid,
      options.useHeight === false ? undefined : asset.shape.height,
    ),
    material =
      asset.kind === 'surface'
        ? createMaterial(
            asset.reflectance,
            asset.shape.referenceEllipsoid.radiiMeters[2] /
              asset.shape.referenceEllipsoid.radiiMeters[0],
          )
        : undefined;
  const medium = asset.atmosphere
    ? createMedium(
        asset.shape.referenceEllipsoid,
        {
          ...asset.atmosphere,
          layers: asset.atmosphere.layers.map((layer, index, layers) =>
            asset.clouds && index === layers.length - 1 && !layers.some((v) => v.state)
              ? { ...layer, state: asset.clouds }
              : layer,
          ),
        },
        options.mediumSteps ?? 16,
      )
    : undefined;
  const rings = asset.rings ? createRingMedium(asset.rings, shape) : undefined;
  const extentMeters = planetExtentMeters(asset, options.useHeight !== false);
  return {
    asset,
    extentMeters: Math.max(extentMeters, asset.rings?.outerRadiusMeters ?? 0),
    trace(ray, light, epoch, blockers = []) {
      const solarAttenuation = asset.rings
        ? { solarTransmittance: (ray: Ray) => Math.exp(-ringRayDepth(asset.rings!, ray)) }
        : {};
      const opaque = [shape, ...blockers];
      const hit = shape.intersect(ray);
      const distance = hit?.distance ?? ray.maximum ?? Infinity;
      const foreground = Math.min(
        distance,
        medium?.interval(ray)?.[0] ?? Infinity,
        asset.rings ? (ringIntersection(asset.rings, ray) ?? Infinity) : Infinity,
      );
      // Foreground occulting bodies mask the entire body/ring/medium aperture.
      if (
        blockers.some((b) => {
          const hit = b.intersect(ray);
          return hit && hit.distance < foreground;
        })
      )
        return {
          radiance: spectralDistribution('W m^-2 sr^-1 nm^-1', Array<number>(12).fill(0)),
          opacity: 0,
        };
      const clipped = { ...ray, maximum: distance },
        values = Array<number>(12).fill(0);
      if (hit && material) {
        for (const incoming of solarDiscDirections(light, hit.point)) {
          const cosine = Math.max(0, dot(hit.normal, incoming));
          if (cosine === 0) continue;
          const shadow = {
            origin: add(hit.point, scale(hit.normal, 0.05)),
            direction: incoming,
            maximum: length(sub(light.center, hit.point)) - light.radiusMeters,
          };
          if (opaque.some((b) => b.intersect(shadow))) continue;
          const t = directMediumTransmission(medium, shadow.origin, incoming, epoch),
            ringT = asset.rings ? Math.exp(-ringRayDepth(asset.rings, shadow)) : 1;
          const brdf = material.evaluate({
            intersection: hit,
            incoming,
            outgoing: scale(ray.direction, -1),
            epoch,
            spectralIrradiance: light.spectralIrradiance,
          });
          for (let b = 0; b < 12; b++)
            values[b]! +=
              (brdf.values[b]! * t[b]! * ringT * illuminationAt(light, hit.point)) / light.samples;
        }
      }
      const transmission = medium?.transmittance(clipped, epoch),
        path = medium?.scattering({
          ray: clipped,
          illumination: light,
          epoch,
          blockers,
          ...solarAttenuation,
        });
      for (let b = 0; b < 12; b++)
        values[b] = values[b]! * (transmission?.values[b] ?? 1) + (path?.values[b] ?? 0);
      const ringDistance = asset.rings ? ringIntersection(asset.rings, clipped) : null;
      let ringTransmission = 1;
      if (rings && ringDistance !== null) {
        const ringT = rings.transmittance(clipped, epoch),
          ringL = rings.scattering({ ray: clipped, illumination: light, epoch, blockers });
        const nearRay = { ...clipped, maximum: ringDistance },
          nearT = medium?.transmittance(nearRay, epoch),
          nearL = medium?.scattering({
            ray: nearRay,
            illumination: light,
            epoch,
            blockers,
            ...solarAttenuation,
          });
        ringTransmission = ringT.values[0]!;
        for (let b = 0; b < 12; b++) {
          const foreground = nearL?.values[b] ?? 0;
          values[b] =
            foreground +
            Math.max(0, values[b]! - foreground) * ringTransmission +
            (nearT?.values[b] ?? 1) * ringL.values[b]!;
        }
      }
      let opacity = hit ? 1 : 0;
      for (let group = 0; group < 3; group++) {
        let meanTransmission = 0;
        for (let band = 0; band < 4; band++)
          meanTransmission += (transmission?.values[group * 4 + band] ?? 1) / 4;
        opacity = Math.max(opacity, 1 - meanTransmission * ringTransmission);
      }
      return { radiance: spectralDistribution('W m^-2 sr^-1 nm^-1', values), opacity };
    },
  };
}
/** Orthographic far-field aperture. Pixel area becomes solid angle at the actual observer distance. */
export function renderPlanet(
  planet: CompiledPlanet,
  observer: Vec3,
  light: SolarIllumination,
  epoch: TimeInstant<'TDB'>,
  resolution: number,
  blockers: readonly Intersectable[] = [],
) {
  if (!Number.isInteger(resolution) || resolution < 2 || resolution > 2048)
    throw new RangeError('Invalid planetary aperture resolution.');
  const toward = normalize(observer),
    right = normalize(
      Math.abs(toward.z) < 0.99 ? { x: -toward.y, y: toward.x, z: 0 } : { x: 1, y: 0, z: 0 },
    ),
    up = {
      x: toward.y * right.z - toward.z * right.y,
      y: toward.z * right.x - toward.x * right.z,
      z: toward.x * right.y - toward.y * right.x,
    };
  const data = new Float32Array(resolution * resolution * 13),
    flux = Array<number>(12).fill(0),
    distance = length(observer),
    extent = planet.extentMeters,
    pixelSolidAngle = ((2 * extent) / resolution / distance) ** 2;
  for (let y = 0; y < resolution; y++)
    for (let x = 0; x < resolution; x++) {
      const origin = add(
          scale(toward, extent * 2),
          add(
            scale(right, ((2 * (x + 0.5)) / resolution - 1) * extent),
            scale(up, ((2 * (y + 0.5)) / resolution - 1) * extent),
          ),
        ),
        sample = planet.trace({ origin, direction: scale(toward, -1) }, light, epoch, blockers),
        offset = (y * resolution + x) * 13;
      for (let b = 0; b < 12; b++) {
        data[offset + b] = sample.radiance.values[b]!;
        flux[b]! += sample.radiance.values[b]! * pixelSolidAngle;
      }
      data[offset + 12] = sample.opacity;
    }
  return {
    data,
    resolution,
    right,
    up,
    toward,
    spectralIrradiance: spectralDistribution('W m^-2 nm^-1', flux),
    extentMeters: extent,
  };
}
