import { expect, it } from 'vitest';
import { astcTables, ENDPOINT_BITS, endpointValue, trits } from '../src/render/astc.ts';

it('packs every group of five trits, and leaves the bits of missing ones zero', () => {
  const table = astcTables();
  /** Bits stored for the first n trits of a group (ISE: ⌈8n/5⌉). */
  const stored = [0, 2, 4, 5, 7, 8];
  for (let sum = 0; sum < 243; sum++) {
    const digits = Array.from({ length: 5 }, (_, i) => Math.floor(sum / 3 ** i) % 3);
    expect(trits(table[512 + sum]!)).toEqual(digits);
    const used = digits.findLastIndex((d) => d > 0) + 1;
    expect(table[512 + sum]! >> stored[used]!).toBe(0);
  }
});

it('finds the nearest endpoint of each quantization', () => {
  const table = astcTables();
  for (const [n, bits] of ENDPOINT_BITS.entries()) {
    const values = new Set<number>();
    for (let trit = 0; trit < 3; trit++)
      for (let low = 0; low < 1 << bits; low++) values.add(endpointValue(bits, low, trit));
    // As many levels as codes, from black to white.
    expect(values.size).toBe(3 << bits);
    expect([Math.min(...values), Math.max(...values)]).toEqual([0, 255]);
    for (let v = 0; v < 256; v++) {
      const entry = table[256 * n + v]!,
        got = entry >> 16;
      expect(endpointValue(bits, entry & 255, (entry >> 8) & 3)).toBe(got);
      expect(Math.abs(got - v)).toBe(Math.min(...[...values].map((x) => Math.abs(x - v))));
    }
  }
});
