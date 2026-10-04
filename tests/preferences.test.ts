import test from "node:test";
import assert from "node:assert/strict";
import { parsePreferences } from "../src/local/preferences.ts";
import { DEFAULT_CALIBRATION } from "../src/observation/projection.ts";

const preferences = {
  version: 1, observer: { name: "Kyiv", latitude: 50.45, longitude: 30.52, elevation: 179 },
  layers: { atmosphere: true, constellations: true, grid: false, landscape: true, labels: true, milkyWay: true },
  optics: "eye", exposure: 0, limitingMagnitude: 6.5, date: "2026-10-04T19:00:00Z", timeScale: 0,
};
test("local preferences normalize dates and reject incompatible or unsafe imports", () => {
  assert.equal(parsePreferences(JSON.stringify(preferences))?.date, "2026-10-04T19:00:00.000Z");
  for (const value of [null, {}, { ...preferences, version: 2 },
    { ...preferences, observer: { ...preferences.observer, latitude: 91 } },
    { ...preferences, exposure: 5 }, { ...preferences, date: "1800-01-01" },
    { ...preferences, layers: { ...preferences.layers, grid: "true" } }]) {
    assert.equal(parsePreferences(JSON.stringify(value)), null);
  }
  assert.equal(parsePreferences("not json"), null);
  const calibrated={...preferences,projection:"human-wide",displayCalibration:{...DEFAULT_CALIBRATION,calibrated:true}};
  assert.deepEqual(parsePreferences(JSON.stringify(calibrated))?.displayCalibration,calibrated.displayCalibration);
  assert.equal(parsePreferences(JSON.stringify({...calibrated,projection:"unknown"})),null);
  assert.equal(parsePreferences(JSON.stringify({...calibrated,displayCalibration:{...DEFAULT_CALIBRATION,pixelsPerMm:0}})),null);
});
