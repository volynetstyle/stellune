import {
  calculateBodyEphemerides,
  orientBodies,
  equatorialToHorizontalMatrix,
  equatorialDirection,
} from '../astronomy/ephemeris.ts';
import type { BodyEphemeris, BodyPosition, ObserverLocation } from '../astronomy/ephemeris.ts';
import { magnitudeToVBandIrradiance, sphereOcclusion } from './index.ts';
import { direction, position, utcInstant } from './units.ts';
import type { Direction, Position, TimeInstant } from './units.ts';
import { solarSpectrum, lunarSpectrum } from './sources.ts';
import { spectralDistribution } from './spectrum.ts';
import type { SpectralDistribution } from './spectrum.ts';
import { SPECTRAL_RESPONSE_WEIGHTS } from './photometry.ts';
import { apparentAltitudeDegrees, observerRefractionScale } from './geometry/refraction.ts';
import type { AtmosphereOpticalState } from './atmosphere/state.ts';
import { PLANET_RADIUS_KM } from './atmosphere/state.ts';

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
    albedoMap?: string;
    northPole?: LocalVector;
  };
  physicalCenter: Position<'HOR-EUS', 'AU'>;
  incomingLight: PhysicalSphere;
  occluders: PhysicalSphere[];
  visibility: number;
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
const scale = (v: LocalVector, k: number): LocalVector => ({
  x: v.x * k,
  y: v.y * k,
  z: v.z * k,
});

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
): ObservationFrame {
  const physical = orientBodies(date, location, ephemerides, false);
  const equatorialToLocal = equatorialToHorizontalMatrix(date, location);
  const apparent = atmosphere
    ? opticalState
      ? physical.map((body) => ({
          ...body,
          altitude: apparentAltitudeDegrees(body.altitude, opticalState),
        }))
      : orientBodies(date, location, ephemerides, true)
    : physical;
  const centers = physical.map((body) =>
    position(
      'HOR-EUS',
      'AU',
      scale(horizontalDirection(body.azimuth, body.altitude), body.distanceAu),
    ),
  );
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
  const solarVisibility = sphereOcclusion(
    { x: 0, y: 0, z: 0 },
    solar,
    lunar,
  ).sunlightVisibleFraction;
  const radiators = apparent.map((geometry, index): ObservedRadiator => {
    const emissive = index === 0;
    const occluders = emissive ? [lunar] : index === 1 ? [earth] : [];
    const radiusAu = geometry.distanceAu * Math.sin(geometry.angularRadius);
    const shape: ObservedRadiator['shape'] = {
      radiusAu,
      surface: emissive ? 'emissive' : index === 1 ? 'lommel-seeliger' : 'lambert',
    };
    if (index === 1) {
      shape.albedoMap = '/textures/moon.jpg';
      const pole = equatorialDirection(269.9949 / 15, 66.5392);
      const m = equatorialToLocal;
      shape.northPole = {
        x: m[0]! * pole.x + m[1]! * pole.y + m[2]! * pole.z,
        y: m[4]! * pole.x + m[5]! * pole.y + m[6]! * pole.z,
        z: m[8]! * pole.x + m[9]! * pole.y + m[10]! * pole.z,
      };
    }
    const solarDistribution = solarSpectrum(physical[0]!.distanceAu);
    const reflected =
      index === 1
        ? lunarSpectrum(
            physical[0]!.distanceAu,
            geometry.distanceAu * AU_KM,
            Math.acos(Math.max(-1, Math.min(1, 2 * geometry.illumination - 1))),
          )
        : solarDistribution;
    const integral = reflected.values.reduce(
      (sum, value, i) => sum + value * SPECTRAL_RESPONSE_WEIGHTS[i]![1],
      0,
    );
    const spectralIrradiance =
      index < 2
        ? reflected
        : spectralDistribution(
            'W m^-2 nm^-1',
            solarDistribution.values.map(
              (value) => (value * magnitudeToVBandIrradiance(geometry.magnitude)) / integral,
            ),
          );
    const irradiance = spectralIrradiance.values.reduce(
      (sum, value, i) => sum + value * SPECTRAL_RESPONSE_WEIGHTS[i]![1],
      0,
    );
    return {
      geometry,
      direction: direction('HOR-EUS', horizontalDirection(geometry.azimuth, geometry.altitude)),
      physicalCenter: centers[index]!,
      irradiance,
      spectralIrradiance,
      shape,
      incomingLight: solar,
      occluders,
      visibility: emissive
        ? solarVisibility
        : sphereOcclusion(centers[index]!, solar, earth).sunlightVisibleFraction,
    };
  });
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
  return (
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
      ephemerides = calculateBodyEphemerides(date, location);
      epoch = instant;
      observer = { ...location };
    }
    return observe(date, location, atmosphere, ephemerides, opticalState);
  };
}
