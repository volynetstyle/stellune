// Double-precision reference for the published analytic fits, used only by GPU tests.
// Angular inputs are degrees; luminance outputs are cd/m^2.
export interface SkyInput {
  sunAltitude: number;
  moonAltitude: number;
  moonMagnitude: number;
  viewAltitude: number;
  viewAzimuth: number;
  elevation?: number;
  solarVisibility?: number;
  lunarVisibility?: number;
}
export function direction(altitude: number, azimuth = 0): [number, number, number] {
  const a = altitude * Math.PI / 180, z = azimuth * Math.PI / 180;
  return [Math.cos(a) * Math.sin(z), Math.sin(a), Math.cos(a) * Math.cos(z)];
}
export function referenceSky(input: SkyInput): [number, number, number, number] {
  const rad = Math.PI / 180;
  const altitude = input.elevation ?? 179;
  const latitude = 50.4501 * rad, humidity = 0.4, season = 7 * Math.PI / 6;
  const molecular = Math.exp(-altitude / 8200);
  const k = 0.1066 * molecular +
    0.1 * Math.exp(-altitude / 1500) * (1 - 0.32 / Math.log(humidity)) ** 1.33 * (1 + 0.33 * Math.sin(season)) +
    0.031 * molecular * (3 + 0.4 * (latitude * Math.cos(season) - Math.cos(3 * latitude))) / 3 +
    0.031 * 0.94 * humidity * Math.E * molecular;
  const airMass = (alt: number) => {
    const c = Math.max(0, Math.sin(alt * rad));
    return 1 / (c + 0.025 * Math.exp(-11 * c));
  };
  const attenuation = (alt: number) => 10 ** (-0.4 * k * airMass(alt));
  const view = direction(Math.abs(input.viewAltitude), input.viewAzimuth);
  const separation = (alt: number, az: number) => {
    const source = direction(alt, az);
    const cosine = Math.min(Math.cos(rad), Math.max(-1, view.reduce((sum, value, i) => sum + value * source[i]!, 0)));
    return { cosine, radians: Math.acos(cosine) };
  };
  const sun = separation(input.sunAltitude, 0), moon = separation(input.moonAltitude, 180);
  const phase = (angle: typeof sun, solar = false) =>
    18886.28 / angle.radians ** 2 + 10 ** (6.15 - (angle.radians + (solar ? 0.001 : 0)) * 1.43239) +
    229086.77 * (1.06 + angle.cosine ** 2);
  const viewTransmission = attenuation(Math.abs(input.viewAltitude));
  const solarTransmission = attenuation(input.sunAltitude);
  const lunarTransmission = attenuation(input.moonAltitude);
  const daylight = 9.289663e-12 * (1 - viewTransmission) *
    (phase(sun, true) * solarTransmission + 440000 * (1 - solarTransmission));
  const exponent = -6.724 + 22.918312 * input.sunAltitude * rad +
    0.063661977 * (Math.PI / 2 - Math.abs(input.viewAltitude) * rad) / Math.max(k, 0.05);
  const twilight = 10 ** Math.max(-32, Math.min(12, exponent)) * 1.7453293 / sun.radians * (1 - viewTransmission);
  const solar = Math.min(daylight, twilight) * (input.solarVisibility ?? 1);
  const lunar = 10 ** (-0.4 * (input.moonMagnitude + 54.32)) * (1 - viewTransmission) *
    (phase(moon) * lunarTransmission + 440000 * (1 - lunarTransmission)) *
    Math.max(0, Math.min(1, input.moonAltitude / 15)) * (input.lunarVisibility ?? 1);
  const cosineZenith = Math.sin(Math.abs(input.viewAltitude) * rad);
  const night = (1e-13 + 0.3e-13 * Math.cos(0.57118 * 34)) * viewTransmission *
    (0.4 + 0.6 / Math.sqrt(0.04 + 0.96 * cosineZenith ** 2));
  const toCd = 1e-5 / Math.PI / 1.11e-15;
  return [solar * toCd, lunar * toCd, night * toCd, k];
}
