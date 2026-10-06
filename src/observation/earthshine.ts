/** Uniform Lambertian Earth approximation (Jensen et al., Night Rendering).
 * solarIrradiance is the incident V-band irradiance at Earth, distance and
 * radius use the same units, phaseCosine is Sun–Earth–Moon phase cosine.
 */
export function earthshineIrradiance(
  solarIrradiance: number,
  earthRadius: number,
  lunarDistance: number,
  phaseCosine: number,
): number {
  const alpha = Math.acos(Math.max(-1, Math.min(1, phaseCosine)));
  const phase = Math.max(0, (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI);
  return solarIrradiance * (2 / 3) * 0.3 * (earthRadius / lunarDistance) ** 2 * phase;
}
