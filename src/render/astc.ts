// Tables of the ASTC encoder (shaders/astc.wgsl). ASTC stores an endpoint as a trit and a few bits, and five trits
// together as eight bits (Khronos Data Format Specification 1.3, §23.12 and §23.13).

/** Colour endpoints of one trit and `bits` bits: 192 levels for 6, 48 for 4. */
export const ENDPOINT_BITS = [6, 4] as const;

/** The 8-bit value the hardware reads from an endpoint (§23.13, colour endpoint unquantization). */
export function endpointValue(bits: 6 | 4, low: number, trit: number) {
  const a = low & 1 ? 0x1ff : 0,
    high = low >> 1;
  const [b, c] = bits === 6 ? [(high << 4) | (high >> 4), 5] : [(high << 6) | high, 22];
  return (a & 0x80) | (((trit * c + b) ^ a) >> 2);
}

/** Five trits from their eight bits (§23.12). */
export function trits(t: number): [number, number, number, number, number] {
  const bit = (v: number, i: number) => (v >> i) & 1;
  let c = t & 31,
    t3 = (t >> 5) & 3,
    t4 = bit(t, 7);
  if (((t >> 2) & 7) === 7) {
    c = ((t >> 3) & 28) | (t & 3);
    t3 = t4 = 2;
  } else if (t3 === 3) {
    t3 = t4;
    t4 = 2;
  }
  if ((c & 3) === 3) return [(bit(c, 3) << 1) | (bit(c, 2) & ~bit(c, 3)), bit(c, 4), 2, t3, t4];
  if (((c >> 2) & 3) === 3) return [c & 3, 2, 2, t3, t4];
  return [(bit(c, 1) << 1) | (bit(c, 0) & ~bit(c, 1)), (c >> 2) & 3, bit(c, 4), t3, t4];
}

/**
 * For each of the ENDPOINT_BITS, by 8-bit value, the nearest endpoint: its bits, its trit << 8, its value << 16.
 * Then the eight bits of five trits, by t₀ + 3 t₁ + 9 t₂ + 27 t₃ + 81 t₄. The smallest that fits, so that the bits of
 * trits past the last value, which are not stored, are zero.
 */
export function astcTables() {
  const table = new Uint32Array(2 * 256 + 243);
  for (const [n, bits] of ENDPOINT_BITS.entries()) {
    for (let value = 0; value < 256; value++) {
      let best = Infinity;
      for (let trit = 0; trit < 3; trit++)
        for (let low = 0; low < 1 << bits; low++) {
          const got = endpointValue(bits, low, trit);
          if (Math.abs(got - value) >= best) continue;
          best = Math.abs(got - value);
          table[256 * n + value] = low | (trit << 8) | (got << 16);
        }
    }
  }
  for (let t = 255; t >= 0; t--) table[512 + trits(t).reduceRight((sum, digit) => 3 * sum + digit, 0)] = t;
  return table;
}
