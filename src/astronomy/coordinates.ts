/** Unit direction in the equatorial frame; no ephemeris engine is needed. */
export function equatorialDirection(raHours: number, decDegrees: number) {
  const ra = (raHours * Math.PI) / 12;
  const dec = (decDegrees * Math.PI) / 180;
  return { x: Math.cos(dec) * Math.cos(ra), y: Math.cos(dec) * Math.sin(ra), z: Math.sin(dec) };
}
