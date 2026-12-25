// The air of the program at 45° north, sea level, as its shaders get it, and its band tables: printed for the reference.
import { localEarthRadius } from '../../src/astro/earth.ts';
import { CLEAR_SKY, atmosphereProfile, bandCoefficients } from '../../src/physics/atmosphere.ts';
import { refractionTable } from '../../src/physics/refraction.ts';
import * as spectral from '../../src/physics/spectralData.ts';

const radiusKm = localEarthRadius(45);
const { topKm, table } = atmosphereProfile(CLEAR_SKY);
const { rayleigh, aerosol, ozone } = bandCoefficients(CLEAR_SKY);
// Rays from a height, km, at an angle above the horizon, degrees, and how far the program bends them in band 6, radians.
// Its table is right to 0.05 seconds of arc (spec/validation.md).
const bent = (
  [
    [0, 0],
    [0, 5],
    [10, -2],
    [30, -4.5],
  ] as const
).map(([km, up]) => [km, up, refractionTable(CLEAR_SKY, radiusKm, km).at((up * Math.PI) / 180)]);
console.log(
  JSON.stringify({
    radiusKm,
    topKm,
    table: [...table],
    rayleigh: [...rayleigh],
    aerosol: [...aerosol],
    ozone: [...ozone],
    albedo: CLEAR_SKY.aerosolAlbedo,
    g: CLEAR_SKY.aerosolAsymmetry,
    ground: CLEAR_SKY.groundAlbedo,
    refractivity: spectral.AIR_REFRACTIVITY,
    bent,
    nm: spectral.BAND_CENTRE_NM,
    sun: spectral.SOLAR_IRRADIANCE,
    x: spectral.CIE_X,
    y: spectral.CIE_Y,
    z: spectral.CIE_Z,
  }),
);
