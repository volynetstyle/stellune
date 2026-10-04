export type LinearRgb = readonly [number, number, number];

/** Nominal Johnson V: 3.6e-8 W/m²/µm spectral density × 0.088 µm effective width. */
export const V_BAND_ZERO_MAGNITUDE_IRRADIANCE = 3.6e-8 * 0.088;

/** Approximate band-integrated irradiance in W/m², not bolometric flux or radiance. */
export function magnitudeToVBandIrradiance(magnitude: number): number {
  if (!Number.isFinite(magnitude))
    throw new RangeError("Magnitude must be finite.");
  return V_BAND_ZERO_MAGNITUDE_IRRADIANCE * 10 ** (-0.4 * magnitude);
}

export function vBandIrradianceToMagnitude(irradiance: number): number {
  if (!Number.isFinite(irradiance) || irradiance <= 0)
    throw new RangeError("Irradiance must be positive and finite.");
  return -2.5 * Math.log10(irradiance / V_BAND_ZERO_MAGNITUDE_IRRADIANCE);
}

/** Ballesteros (2012) blackbody approximation; reddening and stellar absorption lines are omitted. */
export function bvToTemperature(bv: number): number {
  if (!Number.isFinite(bv) || bv < -0.4 || bv > 2.5) {
    throw new RangeError(
      "The B−V approximation requires a color index from −0.4 to 2.5.",
    );
  }
  return 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
}

/** Planck radiance Bλ in W/(m² sr nm), using exact SI h, c, k. */
export function planckSpectralRadiance(
  wavelengthNm: number,
  temperatureKelvin: number,
): number {
  if (
    !Number.isFinite(wavelengthNm) ||
    wavelengthNm <= 0 ||
    !Number.isFinite(temperatureKelvin) ||
    temperatureKelvin <= 0
  ) {
    throw new RangeError(
      "Wavelength and temperature must be positive and finite.",
    );
  }
  const wavelengthMeters = wavelengthNm * 1e-9;
  const h = 6.62607015e-34;
  const c = 299792458;
  const k = 1.380649e-23;
  return (
    ((2 * h * c * c) /
      wavelengthMeters ** 5 /
      Math.expm1((h * c) / (wavelengthMeters * k * temperatureKelvin))) *
    1e-9
  );
}

/** Wyman/Sloan/Shirley (2013) smooth fit to the CIE 1931 2° color matching functions. */
function cie1931Approximation(wavelengthNm: number): LinearRgb {
  const gaussian = (center: number, left: number, right: number) => {
    const t = (wavelengthNm - center) * (wavelengthNm < center ? left : right);
    return Math.exp(-0.5 * t * t);
  };
  return [
    0.362 * gaussian(442, 0.0624, 0.0374) +
      1.056 * gaussian(599.8, 0.0264, 0.0323) -
      0.065 * gaussian(501.1, 0.049, 0.0382),
    0.821 * gaussian(568.8, 0.0213, 0.0247) +
      0.286 * gaussian(530.9, 0.0613, 0.0322),
    1.217 * gaussian(437, 0.0845, 0.0278) +
      0.681 * gaussian(459, 0.0385, 0.0725),
  ];
}

/**
 * Integrates an approximate blackbody spectrum against CIE XYZ, then converts to linear sRGB.
 * This is RGB chromaticity, not a spectral transport implementation. Output has luminance 1;
 * channels may exceed 1, which is intentional for an HDR pipeline. Negative gamut values clamp.
 */
export function blackbodyLinearRgb(temperatureKelvin: number): LinearRgb {
  if (
    !Number.isFinite(temperatureKelvin) ||
    temperatureKelvin < 1000 ||
    temperatureKelvin > 50000
  ) {
    throw new RangeError(
      "The RGB blackbody approximation supports temperatures from 1000 to 50000 K.",
    );
  }
  let x = 0;
  let y = 0;
  let z = 0;
  // Trapezoidal 5 nm quadrature is ample for this smooth analytic color approximation.
  for (let wavelength = 380; wavelength <= 780; wavelength += 5) {
    const [cx, cy, cz] = cie1931Approximation(wavelength);
    const endpointWeight = wavelength === 380 || wavelength === 780 ? 0.5 : 1;
    const energy =
      planckSpectralRadiance(wavelength, temperatureKelvin) * endpointWeight;
    x += cx * energy;
    y += cy * energy;
    z += cz * energy;
  }
  const r = Math.max(0, 3.2404542 * x - 1.5371385 * y - 0.4985314 * z);
  const g = Math.max(0, -0.969266 * x + 1.8760108 * y + 0.041556 * z);
  const b = Math.max(0, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / luminance, g / luminance, b / luminance];
}

export function attenuateRgb(
  rgb: LinearRgb,
  transmission: LinearRgb,
): LinearRgb {
  return [
    rgb[0] * transmission[0],
    rgb[1] * transmission[1],
    rgb[2] * transmission[2],
  ];
}
