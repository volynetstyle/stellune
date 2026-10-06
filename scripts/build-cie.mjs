import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const files = [
  ['CIE_xyz_1931_2deg.csv', 'fa663e3535a7e0763a745993a1f0a192eb0275ac46ad2d1befd7626841e713c1'],
  ['CIE_sle_scotopic.csv', '6a75d3fdbcbf5e9e9a07478511933eefeda953f3e2cc14b74459e5a099ec3759'],
];
const tables = await Promise.all(
  files.map(async ([name, expected]) => {
    const bytes = await readFile(new URL(`../src/data/${name}`, import.meta.url));
    if (createHash('sha256').update(bytes).digest('hex') !== expected)
      throw new Error(`Official CIE checksum mismatch: ${name}`);
    return new Map(
      bytes
        .toString('utf8')
        .trim()
        .split(/\r?\n/)
        .map((row) => {
          const [wavelength, ...values] = row.split(',').map(Number);
          return [wavelength, values];
        }),
    );
  }),
);
const rows = Array.from({ length: 401 }, (_, i) => [
  ...tables[0].get(380 + i),
  tables[1].get(380 + i)[0],
]);
await writeFile(new URL('../src/data/cie-response.json', import.meta.url), JSON.stringify(rows));
console.log('CIE: verified original checksums; generated 401 visible XYZ/scotopic rows.');
