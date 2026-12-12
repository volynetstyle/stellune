// Everything the GPU needs about one instant, computed on the CPU from the observed sky: spectral source irradiance,
// lunar photometry, planets as small discs, and the frames of the galaxy and the ecliptic.
import { AU_KM } from '../astro/apparent.ts';
import type { Sky } from '../astro/sky.ts';
import { matmul, mul, rotX, transpose, type Mat3, type Vec3 } from '../astro/vec.ts';
import { lunarPhotometry, type AlbedoMap, type LunarPhotometry } from '../physics/moon.ts';
import { dispersionRatio } from '../physics/refraction.ts';
import { reflectedIrradiance, slopeForColour, solarIrradiance, solarLimbMean, zodiacalPerS10 } from '../physics/sources.ts';
import { BAND_COUNT } from '../physics/spectralData.ts';

/** ICRS → galactic (Hipparcos, ESA 1997 vol. 1 §1.5.3). */
const ICRS_TO_GALACTIC: Mat3 = [
  [-0.0548755604162154, -0.873437090234885, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669],
];
const OBLIQUITY_J2000 = (84381.406 / 3600) * (Math.PI / 180); // IAU 2006

export interface Source { direction: Vec3; angularRadius: number; irradiance: number[] }
export interface PointBody { direction: Vec3; angularRadius: number; irradiance: number[]; toSun: Vec3; phase: number }

export interface Inputs {
  sun: Source;
  moon: Source;
  moonPhotometry: LunarPhotometry & { utcMs: number; site: Sky['site']; albedo: AlbedoMap };
  moonToSun: Vec3;
  moonBrightAxis: Vec3;
  enuToMoon: Mat3;
  /** Irradiance at the Moon from the sunlit Earth, W m^-2 nm^-1. */
  earthshine: number[];
  sunLimbMean: readonly number[];
  zodiacal: readonly number[];
  dispersion: number[];
  enuToGalactic: Mat3;
  enuToEcliptic: Mat3;
  sunEclipticLongitude: number;
  planets: PointBody[];
}

const dispersion = Array.from({ length: BAND_COUNT }, (_, b) => dispersionRatio(b));

export function computeInputs(sky: Sky, albedo: AlbedoMap, previous?: Inputs): Inputs {
  const earthSunAu = sky.sun.distanceKm / AU_KM;
  const sunAtObserver = solarIrradiance(earthSunAu);
  // Age from the last integration, not the previous frame. A site change alters topocentric libration.
  const cached = previous?.moonPhotometry;
  const photometry = cached && cached.site === sky.site && cached.albedo === albedo && Math.abs(cached.utcMs - sky.instant.utcMs) < 60_000
    ? cached
    : { utcMs: sky.instant.utcMs, site: sky.site, albedo, ...lunarPhotometry({
      direction: sky.moon.direction,
      toSun: sky.moon.toSun,
      enuToMoon: sky.moon.enuToBody,
      phaseAngle: sky.moon.phaseAngle,
      sunMoonDistanceAu: sky.moon.sunDistanceAu,
      earthSunDistanceAu: earthSunAu,
      earthPhaseAngle: sky.earthshine.phaseAngle,
      earthMoonDistanceKm: sky.earthshine.distanceKm,
    }, albedo) };
  // Both terms of the rendered disc illuminate the atmosphere and terrain. Projected solid angle is π sin²α.
  const alpha = sky.moon.angularRadius;
  const sunAtMoon = solarIrradiance(sky.moon.sunDistanceAu);
  const earthshine = photometry.earthshineRelative.map((r, b) => r * sunAtObserver[b]!);
  const projected = Math.sin(alpha) ** 2;
  const moonIrradiance = photometry.reflectance.map((A, b) =>
    projected * (A * sunAtMoon[b]! + photometry.opposition[b]! * earthshine[b]!));

  const enuToGcrs = transpose(sky.gcrsToEnu);
  const enuToEcliptic = matmul(rotX(OBLIQUITY_J2000), enuToGcrs);
  const sunEcliptic = mul(enuToEcliptic, sky.sun.direction);

  const planets = sky.planets.map((p): PointBody => ({
    direction: p.direction,
    angularRadius: p.angularRadius,
    irradiance: reflectedIrradiance(p.magnitude, slopeForColour(p.colourBV)),
    toSun: p.toSun,
    phase: p.phaseAngle,
  }));

  return {
    sun: { direction: sky.sun.direction, angularRadius: sky.sun.angularRadius, irradiance: sunAtObserver },
    moon: { direction: sky.moon.direction, angularRadius: alpha, irradiance: moonIrradiance },
    moonPhotometry: photometry,
    moonToSun: sky.moon.toSun,
    moonBrightAxis: mul(transpose(sky.moon.enuToBody), photometry.brightAxis),
    enuToMoon: sky.moon.enuToBody,
    earthshine,
    sunLimbMean: solarLimbMean,
    zodiacal: zodiacalPerS10,
    dispersion,
    enuToGalactic: matmul(ICRS_TO_GALACTIC, enuToGcrs),
    enuToEcliptic,
    sunEclipticLongitude: Math.atan2(sunEcliptic[1], sunEcliptic[0]),
    planets,
  };
}
