// The two formats the photographed landscapes come in, both equirectangular and linear: Radiance RGBE and OpenEXR.
import { openSync, readSync, closeSync } from 'node:fs';

export interface Image {
  W: number;
  H: number;
  /** Linear Rec. 709, RGB per pixel, row-major. */
  rgb: Float32Array;
}

/** Radiance, run-length encoded. */
export function decodeRgbe(data: Uint8Array): Image {
  let p = 0;
  const line = () => {
    let s = '';
    while (data[p] !== 10) s += String.fromCharCode(data[p++]!);
    p++;
    return s;
  };
  if (!line().startsWith('#?')) throw new Error('Not a Radiance file');
  for (let l = line(); l !== ''; l = line())
    if (l.startsWith('FORMAT=') && l !== 'FORMAT=32-bit_rle_rgbe') throw new Error(l);
  const m = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!m) throw new Error('Unsupported orientation');
  const H = +m[1]!,
    W = +m[2]!;
  const rgb = new Float32Array(W * H * 3),
    scan = new Uint8Array(W * 4);
  for (let y = 0; y < H; y++) {
    if (data[p] !== 2 || data[p + 1] !== 2 || ((data[p + 2]! << 8) | data[p + 3]!) !== W)
      throw new Error('Flat RGBE is not supported');
    p += 4;
    for (let c = 0; c < 4; c++)
      for (let x = 0; x < W;) {
        let n = data[p++]!;
        if (n > 128) {
          n -= 128;
          const v = data[p++]!;
          while (n--) scan[x++ * 4 + c] = v;
        } else while (n--) scan[x++ * 4 + c] = data[p++]!;
      }
    for (let x = 0; x < W; x++) {
      const e = scan[x * 4 + 3]!;
      if (!e) continue;
      const f = 2 ** (e - 136),
        i = (y * W + x) * 3;
      rgb[i] = (scan[x * 4]! + 0.5) * f;
      rgb[i + 1] = (scan[x * 4 + 1]! + 0.5) * f;
      rgb[i + 2] = (scan[x * 4 + 2]! + 0.5) * f;
    }
  }
  return { W, H, rgb };
}

// ------------------------------------------------------------------------------------------------ OpenEXR
// Scan lines of 32-bit float under PIZ (a Haar wavelet of the 16-bit halves of each number, then Huffman
// codes), as in ImfPizCompressor, ImfWav and ImfHuf of OpenEXR. Read block by block: a 16K image is 1.6 GB of floats,
// so it is averaged over `shrink` × `shrink` pixels on the way.

const HUF_SYMBOLS = 65537,
  FAST = 14;
const huf = {
  lengths: new Uint8Array(HUF_SYMBOLS),
  fast: new Int32Array(1 << FAST),
  symbols: new Int32Array(HUF_SYMBOLS),
};

/** Huffman codes of 16-bit symbols; the last symbol of the table repeats the one before it. */
function decodeHuffman(data: Uint8Array, out: Uint16Array, count: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const first = view.getUint32(0, true),
    last = view.getUint32(4, true),
    bits = view.getUint32(12, true);
  if (first >= HUF_SYMBOLS || last >= HUF_SYMBOLS) throw new Error('EXR: bad Huffman table');
  let pos = 20 * 8;
  const take = (n: number) => {
    let v = 0;
    for (; n > 0; n--, pos++) v = v * 2 + ((data[pos >> 3]! >> (7 - (pos & 7))) & 1);
    return v;
  };
  const { lengths, fast, symbols } = huf;
  lengths.fill(0);
  for (let s = first; s <= last; s++) {
    const l = take(6);
    if (l === 63) s += take(8) + 6 - 1;
    else if (l >= 59) s += l - 59 + 2 - 1;
    else lengths[s] = l;
  }
  pos = Math.ceil(pos / 8) * 8;
  const end = pos + bits;

  // Canonical codes: of one length they are consecutive, in the order of their symbols.
  const counts = new Array<number>(59).fill(0),
    starts = new Array<number>(59).fill(0),
    offsets = new Array<number>(60).fill(0);
  for (let s = first; s <= last; s++) counts[lengths[s]!]!++;
  counts[0] = 0;
  for (let l = 58, code = 0; l > 0; l--) {
    starts[l] = code;
    code = Math.floor((code + counts[l]!) / 2);
  }
  for (let l = 1; l <= 58; l++) offsets[l + 1] = offsets[l]! + counts[l]!;
  const next = [...offsets];
  fast.fill(-1);
  for (let s = first; s <= last; s++) {
    const l = lengths[s]!;
    if (!l) continue;
    const k = next[l]!++;
    symbols[k] = s;
    if (l <= FAST) {
      const code = (starts[l]! + k - offsets[l]!) << (FAST - l);
      fast.fill(s * 64 + l, code, code + (1 << (FAST - l)));
    }
  }

  let n = 0;
  while (pos < end) {
    const b = pos >> 3;
    const peek =
      (((data[b]! << 16) | ((data[b + 1] ?? 0) << 8) | (data[b + 2] ?? 0)) >> (24 - FAST - (pos & 7))) &
      ((1 << FAST) - 1);
    const hit = fast[peek]!;
    let symbol: number;
    if (hit >= 0) {
      symbol = hit >> 6;
      pos += hit & 63;
    } else {
      let code = peek,
        l = FAST;
      pos += FAST;
      do {
        if (++l > 58) throw new Error('EXR: bad Huffman code');
        code = code * 2 + take(1);
      } while (code < starts[l]! || code >= starts[l]! + counts[l]!);
      symbol = symbols[offsets[l]! + code - starts[l]!]!;
    }
    if (symbol === last) {
      let run = take(8);
      if (!n || n + run > count) throw new Error('EXR: bad run');
      const v = out[n - 1]!;
      while (run--) out[n++] = v;
    } else {
      if (n >= count) throw new Error('EXR: too many symbols');
      out[n++] = symbol;
    }
  }
  if (n !== count || pos !== end) throw new Error(`EXR: ${n} of ${count} symbols`);
}

/** The inverse Haar wavelet of nx × ny numbers, `ox` and `oy` apart, the largest of them `max`. */
function decodeWavelet(v: Uint16Array, at: number, nx: number, ox: number, ny: number, oy: number, max: number) {
  const small = max < 1 << 14;
  let a = 0,
    b = 0;
  const pair = (l: number, h: number) => {
    if (small) {
      const hi = (h << 16) >> 16;
      const ai = ((l << 16) >> 16) + (hi & 1) + (hi >> 1);
      a = ai & 65535;
      b = (ai - hi) & 65535;
    } else {
      b = (l - (h >> 1)) & 65535;
      a = (h + b - 32768) & 65535;
    }
  };
  let p = 1;
  while (p <= Math.min(nx, ny)) p <<= 1;
  p >>= 1;
  let p2 = p;
  p >>= 1;
  while (p >= 1) {
    const ox1 = ox * p,
      oy1 = oy * p;
    let y = 0;
    for (; y <= ny - p2; y += p2) {
      let x = 0;
      for (; x <= nx - p2; x += p2) {
        const q = at + y * oy + x * ox;
        pair(v[q]!, v[q + oy1]!);
        const i00 = a,
          i10 = b;
        pair(v[q + ox1]!, v[q + oy1 + ox1]!);
        const i01 = a,
          i11 = b;
        pair(i00, i01);
        v[q] = a;
        v[q + ox1] = b;
        pair(i10, i11);
        v[q + oy1] = a;
        v[q + oy1 + ox1] = b;
      }
      if (nx & p) {
        const q = at + y * oy + x * ox;
        pair(v[q]!, v[q + oy1]!);
        v[q] = a;
        v[q + oy1] = b;
      }
    }
    if (ny & p)
      for (let x = 0; x <= nx - p2; x += p2) {
        const q = at + y * oy + x * ox;
        pair(v[q]!, v[q + ox1]!);
        v[q] = a;
        v[q + ox1] = b;
      }
    p2 = p;
    p >>= 1;
  }
}

export function decodeExr(path: string, shrink = 1): Image {
  const file = openSync(path, 'r');
  try {
    const read = (position: number, length: number) => {
      const bytes = new Uint8Array(length);
      const got = readSync(file, bytes, 0, length, position);
      return got === length ? bytes : bytes.subarray(0, got);
    };
    const head = read(0, 1 << 16),
      view = new DataView(head.buffer);
    if (view.getUint32(0, true) !== 20000630 || view.getUint32(4, true) !== 2)
      throw new Error('Not a single-part scan-line EXR');
    let p = 8;
    const text = () => {
      let s = '';
      while (head[p]) s += String.fromCharCode(head[p++]!);
      p++;
      return s;
    };
    const header = new Map<string, { at: number; size: number }>();
    for (let name = text(); name; name = text()) {
      text();
      const size = view.getUint32(p, true);
      header.set(name, { at: p + 4, size });
      p += 4 + size;
    }
    const table = p;
    const at = (name: string) => {
      const a = header.get(name);
      if (!a) throw new Error(`EXR: no ${name}`);
      return a.at;
    };
    if (head[at('compression')] !== 4) throw new Error('EXR: only PIZ is supported');
    const box = at('dataWindow');
    const [x0, y0, x1, y1] = [0, 4, 8, 12].map((o) => view.getInt32(box + o, true)) as [number, number, number, number];
    const channels: string[] = [];
    for (p = at('channels'); head[p];) {
      channels.push(text());
      if (view.getUint32(p, true) !== 2) throw new Error('EXR: only 32-bit float is supported');
      p += 16;
    }
    const colours = ['R', 'G', 'B'].map((name) => channels.indexOf(name)),
      C = channels.length;
    if (colours.includes(-1)) throw new Error(`EXR: channels ${channels.join()}`);

    const w = x1 - x0 + 1,
      h = y1 - y0 + 1,
      LINES = 32,
      blocks = Math.ceil(h / LINES);
    if (w % shrink || h % shrink || LINES % shrink) throw new Error('EXR: the size does not divide');
    const W = w / shrink,
      H = h / shrink,
      rgb = new Float32Array(W * H * 3),
      weight = 1 / shrink ** 2;
    const offsets = new DataView(read(table, blocks * 8).buffer);
    const halves = new Uint16Array(w * LINES * C * 2),
      lut = new Uint16Array(65536),
      pixel = new DataView(new ArrayBuffer(4));
    for (let k = 0; k < blocks; k++) {
      const offset = Number(offsets.getBigUint64(k * 8, true));
      const lead = new DataView(read(offset, 8).buffer);
      const top = lead.getInt32(0, true) - y0,
        size = lead.getInt32(4, true),
        lines = Math.min(LINES, h - top),
        count = w * lines * C * 2;
      const data = read(offset + 8, size);
      if (data.length !== size) throw new Error('EXR: the file is cut short');
      const raw = size === count * 2;
      if (!raw) {
        const d = new DataView(data.buffer);
        const low = d.getUint16(0, true),
          high = d.getUint16(2, true);
        let q = 4,
          max = 0;
        lut.fill(0);
        for (let i = 1; i < 65536; i++) {
          const byte = i >> 3;
          if (byte >= low && byte <= high && data[q + byte - low]! & (1 << (i & 7))) lut[++max] = i;
        }
        if (low <= high) q += high - low + 1;
        decodeHuffman(data.subarray(q + 4, q + 4 + d.getInt32(q, true)), halves, count);
        for (let c = 0; c < C; c++)
          for (let j = 0; j < 2; j++) decodeWavelet(halves, c * w * lines * 2 + j, w, 2, lines, w * 2, max);
        for (let i = 0; i < count; i++) halves[i] = lut[halves[i]!]!;
      }
      const d = raw ? new DataView(data.buffer) : undefined;
      for (const [colour, c] of colours.entries())
        for (let y = 0; y < lines; y++) {
          const row = Math.floor((top + y) / shrink) * W;
          for (let x = 0; x < w; x++) {
            let value: number;
            if (d) value = d.getFloat32(((y * C + c) * w + x) * 4, true);
            else {
              const i = ((c * lines + y) * w + x) * 2;
              pixel.setUint32(0, halves[i]! + halves[i + 1]! * 65536);
              value = pixel.getFloat32(0);
            }
            rgb[(row + Math.floor(x / shrink)) * 3 + colour]! += value * weight;
          }
        }
    }
    return { W, H, rgb };
  } finally {
    closeSync(file);
  }
}
