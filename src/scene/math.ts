import * as THREE from "three";

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const WORLD_UP = new THREE.Vector3(0, 1, 0);
export const CAMERA_EYE_HEIGHT = 1.62;

export function sphericalToCartesian(
  radius: number,
  azimuth: number,
  altitude: number,
) {
  const cosAlt = Math.cos(altitude);

  return new THREE.Vector3(
    Math.sin(azimuth) * cosAlt * radius,
    Math.sin(altitude) * radius,
    -Math.cos(azimuth) * cosAlt * radius,
  );
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function lerpAngle(a: number, b: number, t: number) {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * t;
}

export function normalizeAnglePositive(value: number) {
  value %= Math.PI * 2;
  return value < 0 ? value + Math.PI * 2 : value;
}

export function createPrng(seed: number) {
  let state = seed >>> 0;

  return function random() {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
