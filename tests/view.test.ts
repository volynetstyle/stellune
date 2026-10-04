import test from "node:test";
import assert from "node:assert/strict";
import { humanVerticalFov, angularRadiusPixels, gazeWeightedRadiance } from "../src/observation/view.ts";
import { earthshineIrradiance } from "../src/observation/earthshine.ts";

test("physical screen angle keeps a half-degree Moon at the calibrated size", () => {
  for (const height of [600,727,900,1080,1440]) {
    const vertical = humanVerticalFov(height);
    const diameter=2*angularRadiusPixels(.25*Math.PI/180,vertical,height);
    assert.ok(diameter>19 && diameter<20);
    assert.ok(vertical<40);
  }
  assert.throws(() => humanVerticalFov(0), RangeError);
});

test("a half-degree disc has its physical perspective footprint at wide and narrow FOV", () => {
  const radius = 0.25*Math.PI/180;
  for (const fov of [2, 64, 90, 135]) {
    const pixels = angularRadiusPixels(radius, fov, 900);
    const recovered = Math.atan(pixels * 2 * Math.tan(fov*Math.PI/360) / 900);
    assert.ok(Math.abs(recovered-radius) < 1e-12);
    assert.equal(angularRadiusPixels(radius,fov,1800),2*pixels);
  }
  assert.ok(angularRadiusPixels(radius,90,900) < 2);
});

test("gaze metering responds to physical flux, not apparent sprite size", () => {
  const centered = gazeWeightedRadiance(1e-5,0);
  assert.equal(gazeWeightedRadiance(2e-5,0),2*centered);
  assert.ok(gazeWeightedRadiance(1e-5,30*Math.PI/180) < centered*1e-6);
  assert.equal(gazeWeightedRadiance(0,0),0);
});

test("earthshine follows Earth phase and inverse square distance", () => {
  const fullEarth = earthshineIrradiance(157,6371,384400,1);
  assert.ok(fullEarth > 0.008 && fullEarth < 0.009);
  assert.ok(earthshineIrradiance(157,6371,384400,-1) < 1e-15);
  assert.equal(earthshineIrradiance(157,6371,768800,1),fullEarth/4);
  assert.ok(Math.abs(earthshineIrradiance(157,6371,384400,0)/fullEarth-1/Math.PI)<1e-12);
});
