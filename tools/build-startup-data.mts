import { projectPath } from './lib/project.ts';
import { readFile, writeFile } from 'node:fs/promises';
import { bvToTemperature, blackbodyLinearRgb } from '../src/science/radiometry/photometric.ts';
import { stellarSpectrum } from '../src/science/radiometry/sources.ts';
import response from '../src/data/cie-response.json' with { type: 'json' };
import {
  SPECTRAL_WAVELENGTHS_NM,
  SPECTRAL_WEIGHTS_NM,
} from '../src/science/radiometry/spectrum.ts';

const SPECTRAL_RESPONSE_WEIGHTS = SPECTRAL_WAVELENGTHS_NM.map(
  (wavelength, i): [number, number, number, number] => {
    const row = response[wavelength - 380]!;
    const weight = SPECTRAL_WEIGHTS_NM[i]!;
    return [row[0]! * weight, row[1]! * weight, row[2]! * weight, row[3]! * weight * 1700];
  },
);
function continuum(luminance: number, shape = Array<number>(12).fill(1)) {
  const integral = shape.reduce(
    (sum, value, i) => sum + value * SPECTRAL_RESPONSE_WEIGHTS[i]![1]! * 683,
    0,
  );
  return shape.map((value) => (value * luminance) / integral);
}
await writeFile(
  projectPath('src/data/sky-photometry.json'),
  JSON.stringify({
    responseWeights: SPECTRAL_RESPONSE_WEIGHTS,
    airglow: continuum(0.00012, [0.2, 0.2, 0.2, 0.2, 0.2, 0.3, 2, 0.3, 0.8, 0.5, 0.3, 0.2]),
    integratedStarlight: continuum(0.00003),
    zodiacal: continuum(0.00004),
  }),
);

const rows = JSON.parse(await readFile(projectPath('src/data/stars.json'), 'utf8'));
const indices = [...new Set<number>(rows.map((row: unknown[]) => Number(row[4])))].sort(
  (a, b) => a - b,
);
const stellar = indices.map((index) => {
  const temperature = bvToTemperature(Math.max(-0.4, Math.min(2.5, index)));
  const rgb = blackbodyLinearRgb(temperature);
  const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  const spectrum = stellarSpectrum(
    temperature,
    1,
    SPECTRAL_RESPONSE_WEIGHTS.map((row) => row[1]),
  );
  return [index, ...rgb.map((value) => value / Math.max(0.01, luminance)), ...spectrum.values];
});
const packed = new Float32Array(stellar.flat());
await writeFile(
  projectPath('src/data/stellar-photometry.json'),
  JSON.stringify({
    stride: 16,
    data: Buffer.from(packed.buffer).toString('base64'),
  }),
);
console.log(`Prepared photometry for ${indices.length} stellar colour indices.`);
