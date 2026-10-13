import {
  calculateBodyEphemerides,
  orientBodies,
  equatorialToHorizontalMatrix,
} from '../astronomy/ephemeris.ts';
import type { BodyEphemeris, BodyPosition, ObserverLocation } from '../astronomy/ephemeris.ts';
import { sphereVisibility, sphereMayOcclude } from './occlusion.ts';
import { position, utcInstant } from './units.ts';
import type { Direction, Position, TimeInstant } from './units.ts';
import { solarSpectrum, lunarSpectrum } from './sources.ts';
import { spectralDistribution } from './spectrum.ts';
import type { SpectralDistribution } from './spectrum.ts';
import { SPECTRAL_RESPONSE_WEIGHTS } from './photometry.ts';
import { apparentAltitudeDegrees, observerRefractionScale } from './geometry/refraction.ts';
import type { AtmosphereOpticalState } from './atmosphere/state.ts';
import { PLANET_RADIUS_KM } from './atmosphere/state.ts';
import { planetWorldState } from '../planetary/world.ts';
import type { PlanetWorldState } from '../planetary/world.ts';
import type { PlanetAsset } from '../planetary/types.ts';
import type { SpiceEphemeris } from '../planetary/spice.ts';
import { SpiceCoverageError } from '../planetary/spice.ts';
import { length } from '../../shared/vector.ts';
import { validatePlanet } from '../planetary/validation.ts';

export type LocalVector = { x: number; y: number; z: number };
export interface PhysicalSphere {
  center: Position<'HOR-EUS', 'AU'>;
  radius: number;
}
export interface ObservedRadiator {
  geometry: BodyPosition;
  direction: Direction<'HOR-EUS'>;
  irradiance: number;
  spectralIrradiance: SpectralDistribution<'W m^-2 nm^-1'>;
  shape: {
    radiusAu: number;
    surface: 'emissive' | 'lommel-seeliger' | 'lambert';
    northPole?: LocalVector;
  };
  physicalCenter: Position<'HOR-EUS', 'AU'>;
  incomingLight: PhysicalSphere;
  occluders: PhysicalSphere[];
  visibility: number;
  planet?: PlanetWorldState;
  illuminatesObserver?: boolean;
}
export interface ObservationFrame {
  instant: TimeInstant<'UTC'>;
  date: Date;
  location: ObserverLocation;
  equatorialToLocal: number[];
  radiators: ObservedRadiator[];
  solarVisibility: number;
  refractionScale: number;
}
const AU_KM = 149597870.7;
export function horizontalDirection(azimuth: number, altitude: number): LocalVector {
  const az = (azimuth * Math.PI) / 180,
    alt = (altitude * Math.PI) / 180;
  return {
    x: Math.sin(az) * Math.cos(alt),
    y: Math.sin(alt),
    z: -Math.cos(az) * Math.cos(alt),
  };
}
/**
 * Renderer-independent state → observed geometry → radiometry → visibility.
 * State/shape/appearance are distinct; WebGL receives local directions only.
 * The initial provider is Astronomy Engine (not JPL/SPICE or IERS EOP).
 */
export function observe(
  date: Date,
  location: ObserverLocation,
  atmosphere: boolean,
  ephemerides: readonly BodyEphemeris[] = calculateBodyEphemerides(date, location),
  opticalState?: AtmosphereOpticalState,
  assets?: ReadonlyMap<string, PlanetAsset>,
): ObservationFrame {
  const physical = orientBodies(date, location, ephemerides, false);
  const equatorialToLocal = equatorialToHorizontalMatrix(date, location);
  let apparent = physical;
  if (atmosphere && opticalState) {
    apparent = new Array<BodyPosition>(physical.length);
    for (let i = 0; i < physical.length; i++) {
      const body = physical[i]!;
      apparent[i] = {
        ...body,
        altitude: apparentAltitudeDegrees(body.altitude, opticalState),
      };
    }
  } else if (atmosphere) {
    apparent = orientBodies(date, location, ephemerides, true);
  }
  const centers = new Array<Position<'HOR-EUS', 'AU'>>(physical.length);
  for (let i = 0; i < physical.length; i++) {
    const body = physical[i]!;
    const azimuth = body.azimuth * (Math.PI / 180);
    const altitude = body.altitude * (Math.PI / 180);
    const cosAltitude = Math.cos(altitude);
    const x = Math.sin(azimuth) * cosAltitude * body.distanceAu;
    const y = Math.sin(altitude) * body.distanceAu;
    const z = -Math.cos(azimuth) * cosAltitude * body.distanceAu;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
      throw new RangeError('Position components must be finite.');
    centers[i] = { x, y, z, frame: 'HOR-EUS', unit: 'AU' };
  }
  const solar: PhysicalSphere = { center: centers[0]!, radius: 695700 / AU_KM };
  const earth: PhysicalSphere = {
    center: position('HOR-EUS', 'AU', {
      x: 0,
      y: -(PLANET_RADIUS_KM + location.elevation / 1000) / AU_KM,
      z: 0,
    }),
    radius: PLANET_RADIUS_KM / AU_KM,
  };
  const lunar: PhysicalSphere = { center: centers[1]!, radius: 1737.4 / AU_KM };
  const solarVisibility = sphereVisibility({ x: 0, y: 0, z: 0 }, solar, lunar);
  const solarDistribution = solarSpectrum(physical[0]!.distanceAu);
  let solarIntegral = 0;
  for (let i = 0; i < solarDistribution.values.length; i++)
    solarIntegral += solarDistribution.values[i]! * SPECTRAL_RESPONSE_WEIGHTS[i]![1];
  const radiators = new Array<ObservedRadiator>(apparent.length);
  for (let index = 0; index < apparent.length; index++) {
    const geometry = apparent[index]!;
    const emissive = index === 0;
    const otherBodies = centers.flatMap((center, other) =>
      other === 0 || other === index || (emissive && other === 1)
        ? []
        : [
            {
              center,
              radius: physical[other]!.distanceAu * Math.sin(physical[other]!.angularRadius),
            },
          ],
    );
    const candidates = otherBodies.filter(
      (blocker) =>
        sphereMayOcclude(
          centers[index]!,
          solar,
          blocker,
          geometry.distanceAu * Math.sin(geometry.angularRadius),
        ) ||
        sphereMayOcclude(
          { x: 0, y: 0, z: 0 },
          {
            center: centers[index]!,
            radius: geometry.distanceAu * Math.sin(geometry.angularRadius),
          },
          blocker,
        ),
    );
    const occluders = emissive ? [lunar, ...candidates] : [earth, ...candidates];
    const radiusAu = geometry.distanceAu * Math.sin(geometry.angularRadius);
    const shape: ObservedRadiator['shape'] = {
      radiusAu,
      surface: emissive ? 'emissive' : index === 1 ? 'lommel-seeliger' : 'lambert',
    };
    if (index === 1) {
      const poleRa = 269.9949 * (Math.PI / 180);
      const poleDec = 66.5392 * (Math.PI / 180);
      const poleCosDec = Math.cos(poleDec);
      const poleX = poleCosDec * Math.cos(poleRa);
      const poleY = poleCosDec * Math.sin(poleRa);
      const poleZ = Math.sin(poleDec);
      const m = equatorialToLocal;
      shape.northPole = {
        x: m[0]! * poleX + m[1]! * poleY + m[2]! * poleZ,
        y: m[4]! * poleX + m[5]! * poleY + m[6]! * poleZ,
        z: m[8]! * poleX + m[9]! * poleY + m[10]! * poleZ,
      };
    }
    let reflected = solarDistribution;
    let integral = solarIntegral;
    if (index === 1) {
      reflected = lunarSpectrum(
        physical[0]!.distanceAu,
        geometry.distanceAu * AU_KM,
        Math.acos(Math.max(-1, Math.min(1, 2 * geometry.illumination - 1))),
      );
      integral = 0;
      for (let i = 0; i < reflected.values.length; i++)
        integral += reflected.values[i]! * SPECTRAL_RESPONSE_WEIGHTS[i]![1];
    }
    let spectralIrradiance: SpectralDistribution<'W m^-2 nm^-1'>;
    if (index < 2) {
      spectralIrradiance = reflected;
    } else {
      const spectralValues = new Array<number>(solarDistribution.values.length);
      // Coarse radiometric estimate for sky/exposure control before GPU aperture integration.
      // The displayed point/disc both use GPU-integrated spectral radiance, never this estimate.
      const config = ephemerides[index]!.physical;
      const sunDistance = config
        ? length(config.sunBodyMeters) / 149597870700
        : physical[0]!.distanceAu;
      const phase = Math.acos(Math.max(-1, Math.min(1, 2 * geometry.illumination - 1)));
      const phaseIntegral = (Math.sin(phase) + (Math.PI - phase) * Math.cos(phase)) / Math.PI;
      const asset = assets?.get(geometry.name);
      const rho = asset?.kind === 'surface' ? asset.reflectance.bands.values[6]! : 0.3;
      const bandIrradiance =
        ((solarIntegral * (physical[0]!.distanceAu / sunDistance) ** 2 * rho * 2) / 3) *
        phaseIntegral *
        Math.sin(geometry.angularRadius) ** 2;
      for (let i = 0; i < solarDistribution.values.length; i++)
        spectralValues[i] = (solarDistribution.values[i]! * bandIrradiance) / integral;
      spectralIrradiance = spectralDistribution('W m^-2 nm^-1', spectralValues);
    }
    let irradiance = 0;
    for (let i = 0; i < spectralIrradiance.values.length; i++)
      irradiance += spectralIrradiance.values[i]! * SPECTRAL_RESPONSE_WEIGHTS[i]![1];
    const azimuth = geometry.azimuth * (Math.PI / 180);
    const altitude = geometry.altitude * (Math.PI / 180);
    const cosAltitude = Math.cos(altitude);
    const directionX = Math.sin(azimuth) * cosAltitude;
    const directionY = Math.sin(altitude);
    const directionZ = -Math.cos(azimuth) * cosAltitude;
    const directionLength = Math.hypot(directionX, directionY, directionZ);
    if (!Number.isFinite(directionLength) || directionLength === 0)
      throw new RangeError('Direction must be finite and nonzero.');
    radiators[index] = {
      geometry,
      direction: {
        x: directionX / directionLength,
        y: directionY / directionLength,
        z: directionZ / directionLength,
        frame: 'HOR-EUS',
      },
      physicalCenter: centers[index]!,
      irradiance,
      spectralIrradiance,
      illuminatesObserver: index === 1,
      shape,
      incomingLight: solar,
      occluders,
      visibility: emissive ? solarVisibility : sphereVisibility(centers[index]!, solar, earth),
      ...(ephemerides[index]!.physical && !emissive
        ? {
            planet: planetWorldState(
              geometry.name,
              ephemerides[index]!.physical!,
              equatorialToLocal,
              assets?.get(geometry.name),
            )!,
          }
        : {}),
    };
  }
  return {
    instant: utcInstant(date),
    date,
    location,
    equatorialToLocal,
    radiators,
    solarVisibility,
    refractionScale: atmosphere ? (opticalState ? observerRefractionScale(opticalState) : 1) : 0,
  };
}

/**
 * Local orientation updates every frame; Equator/Illumination are sampled at most
 * one simulated second apart. Large/reverse time steps and observer changes refresh
 * immediately. At high playback rates this naturally samples every rendered frame.
 * observe() remains the uncached reference for event searches and exact snapshots.
 */
export function createObservationSampler() {
  let epoch = NaN;
  let observer: ObserverLocation | undefined;
  let ephemerides: BodyEphemeris[] = [];
  let spice: SpiceEphemeris | undefined;
  const assets = new Map<string, PlanetAsset>();
  const sample = (
    date: Date,
    location: ObserverLocation,
    atmosphere: boolean,
    opticalState?: AtmosphereOpticalState,
  ): ObservationFrame => {
    const instant = date.getTime();
    if (
      !observer ||
      !Number.isFinite(epoch) ||
      Math.abs(instant - epoch) >= 1000 ||
      observer.latitude !== location.latitude ||
      observer.longitude !== location.longitude ||
      observer.elevation !== location.elevation
    ) {
      let provider = spice;
      if (provider) {
        try {
          provider.state(399, provider.leaps.utcToTdb(date));
        } catch (error) {
          if (!(error instanceof SpiceCoverageError)) throw error;
          provider = undefined;
        }
      }
      try {
        ephemerides = calculateBodyEphemerides(date, location, provider);
      } catch (error) {
        if (!provider || !(error instanceof SpiceCoverageError)) throw error;
        // Reception can be covered while a light-time emission epoch falls outside a kernel.
        ephemerides = calculateBodyEphemerides(date, location);
      }
      epoch = instant;
      observer = { ...location };
    }
    return observe(date, location, atmosphere, ephemerides, opticalState, assets);
  };
  return Object.assign(sample, {
    setSpice(provider: SpiceEphemeris) {
      spice = provider;
      epoch = NaN;
    },
    setAsset(asset: PlanetAsset) {
      validatePlanet(asset);
      assets.set(asset.id, asset);
      epoch = NaN;
    },
  });
}
