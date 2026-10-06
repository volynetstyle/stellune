import test from 'node:test';
import assert from 'node:assert/strict';
import stars from '../src/data/stars.json' with { type: 'json' };
import packed from '../src/data/stellar-photometry.json' with { type: 'json' };
import response from '../src/data/cie-response.json' with { type: 'json' };
import { SPECTRAL_RESPONSE_WEIGHTS } from '../src/engine/observation/photometry.ts';
import {
  SPECTRAL_WAVELENGTHS_NM,
  SPECTRAL_WEIGHTS_NM,
} from '../src/engine/observation/spectrum.ts';
import { bvToTemperature, blackbodyLinearRgb } from '../src/engine/observation/radiometry.ts';
import { stellarSpectrum } from '../src/engine/observation/sources.ts';

test('baked CIE weights exactly match the source quadrature', () => {
  SPECTRAL_WAVELENGTHS_NM.forEach((wavelength, i) => {
    const source = response[wavelength - 380]!;
    assert.deepEqual(
      SPECTRAL_RESPONSE_WEIGHTS[i],
      source.map((value, channel) => value * SPECTRAL_WEIGHTS_NM[i]! * (channel === 3 ? 1700 : 1)),
    );
  });
});

test('every catalog colour retains its original GPU photometry', () => {
  assert.equal(packed.stride, 16);
  const bytes = Uint8Array.from(Buffer.from(packed.data, 'base64'));
  const values = new Float32Array(bytes.buffer);
  const rows = new Map<number, Float32Array>();
  for (let offset = 0; offset < values.length; offset += packed.stride) {
    const row = values.subarray(offset, offset + packed.stride);
    assert.ok(!rows.has(row[0]!));
    rows.set(row[0]!, row);
  }
  for (const index of new Set(stars.map((row) => Number(row[4])))) {
    const row = rows.get(Math.fround(index));
    assert.ok(row, `Missing B-V ${index}`);
    const temperature = bvToTemperature(Math.max(-0.4, Math.min(2.5, index)));
    const rgb = blackbodyLinearRgb(temperature);
    const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    const spectrum = stellarSpectrum(
      temperature,
      1,
      SPECTRAL_RESPONSE_WEIGHTS.map((weights) => weights[1]),
    );
    assert.deepEqual(
      [...row.subarray(1)],
      [
        ...new Float32Array([
          ...rgb.map((value) => value / Math.max(0.01, luminance)),
          ...spectrum.values,
        ]),
      ],
    );
  }
});
