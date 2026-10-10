import * as THREE from 'three';

/** Horizon coordinates to the scene's East/Up/South axes. Angles are radians. */
export function sphericalToCartesian(radius: number, azimuth: number, altitude: number) {
  const cosAlt = Math.cos(altitude);
  return new THREE.Vector3(
    Math.sin(azimuth) * cosAlt * radius,
    Math.sin(altitude) * radius,
    -Math.cos(azimuth) * cosAlt * radius,
  );
}
