// A Stellarium landscape package (https://stellarium.org/landscapes.html): a photographed panorama whose sky has been
// cut out (α), either `spherical` (one equirectangular image) or `old_style` (side images on a cylinder and a ground
// disc). The geometry is Stellarium's own (src/core/modules/Landscape.cpp: getOpacity and the side and ground
// shaders), with A the azimuth from north toward east and e the elevation:
//   azimuth   the left edge of the image (spherical) or of side 0 (old_style) is at A = 90° + angle_rotatez
//             (decor_angle_rotatez), and image x grows with A;
//   spherical rows are linear in e from maptex_top (90°) at the top to maptex_bottom (−90°);
//   old_style side t (0 at the bottom of the side's texCoords) is (tan e − sin s)/sin a, s = decor_angle_shift and
//             a = decor_alt_angle; (tan e − tan s)/tan a with tan_mode; (e − s)/a when calibrated;
//             (tan e − tan s)/(tan(s + a) − tan s) when both;
//   old_style ground is a disc of radius 1 in the plane z = sin(ground_angle_shift) (tan when calibrated or tan_mode),
//             the texture at ((S, E) turned by −ground_angle_rotatez + 1)/2 with y up, S and E the south and east
//             components of the direction; draw_ground_first puts the sides over it.
// Some packages paint the ground disc in one flat colour; with `paintedGround` it is left out and the ground below the
// sides continues the colour of their lowest degree in each direction, blending into its median at the nadir, and the
// photograph's last 3° fade into it.
// Partial coverage away from the sky (more than SKY_EDGE pixels from it) is the author's transparency, such as water
// left see-through for the sky's reflection, not the outline of the land: there the ground is opaque.
// The photographs are display-referred sRGB without the light they were taken in, so the albedo is set by a white
// anchor: the brightest 1 % of the fully covered ground is a white surface of a stated albedo (snow, white paint).
// The relative albedo within the photograph is the sRGB decoding of its pixels; a camera's tone curve and the light
// of the day stay in it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import type { Band } from './output.mts';

const DEG = Math.PI / 180;
const LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export function parseIni(text: string) {
  const out: Record<string, string> = {};
  let section = '';
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const m = /^\[(.+)\]$/.exec(line);
    if (m) {
      section = m[1]!;
      continue;
    }
    const eq = line.indexOf('=');
    if (eq > 0) out[`${section}/${line.slice(0, eq).trim()}`] = line.slice(eq + 1).trim();
  }
  return out;
}

interface Image {
  w: number;
  h: number;
  data: Buffer;
}

/** Bilinear, premultiplied by α, in linear light: [r, g, b, α] into `out`. x, y in pixels from the top left. */
function sample(img: Image, x: number, y: number, wrap: boolean, out: Float32Array) {
  const fx = x - 0.5,
    fy = y - 0.5,
    x0 = Math.floor(fx),
    y0 = Math.floor(fy),
    tx = fx - x0,
    ty = fy - y0;
  out.fill(0);
  for (let k = 0; k < 4; k++) {
    const dx = k & 1,
      dy = k >> 1,
      w = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty);
    if (!w) continue;
    let xx = x0 + dx;
    xx = wrap ? ((xx % img.w) + img.w) % img.w : Math.min(img.w - 1, Math.max(0, xx));
    const yy = Math.min(img.h - 1, Math.max(0, y0 + dy));
    const i = (yy * img.w + xx) * 4,
      a = (img.data[i + 3]! / 255) * w;
    out[0]! += a * LINEAR[img.data[i]!]!;
    out[1]! += a * LINEAR[img.data[i + 1]!]!;
    out[2]! += a * LINEAR[img.data[i + 2]!]!;
    out[3]! += a;
  }
}

const SKY_EDGE = 4;
// Coverage below this is noise of the cut-out (a stitching seam, a faint zenith row) and is sky.
const MIN_ALPHA = 16;

/**
 * The package in `dir` (unzipped), every file it uses checked against `digests` (name → sha256). `white` is the
 * albedo of the brightest 1 % of its ground.
 */
export async function fromStellarium(
  dir: string,
  digests: Record<string, string>,
  white: number,
  { paintedGround = false } = {},
  W = 8192,
): Promise<Band> {
  const read = (name: string) => {
    const expected = digests[name];
    if (!expected) throw new Error(`${name} is not a known file of this package`);
    const bytes = readFileSync(`${dir}/${name}`);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expected) throw new Error(`Unexpected digest of ${name}: ${digest}`);
    return bytes;
  };
  const ini = parseIni(read('landscape.ini').toString('utf8'));
  const num = (key: string, fallback: number) =>
    ini[`landscape/${key}`] !== undefined ? Number(ini[`landscape/${key}`]) : fallback;
  const flag = (key: string) => ['1', 'true'].includes((ini[`landscape/${key}`] ?? '').toLowerCase());
  const image = async (name: string): Promise<Image> => {
    const { data, info } = await sharp(read(name)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { w: info.width, h: info.height, data };
  };
  const type = ini['landscape/type'];
  const H = W / 2;
  const s = new Float32Array(4),
    g = new Float32Array(4);

  // Per output pixel: premultiplied linear colour and coverage, in `s`.
  let shade: (A: number, e: number) => void;
  let top: number,
    bottom = -90;
  if (type === 'spherical') {
    const map = await image(ini['landscape/maptex']!);
    const rotate = num('angle_rotatez', 0),
      mapTop = num('maptex_top', 90),
      mapBottom = num('maptex_bottom', -90);
    // The highest image row with any coverage bounds the band.
    let firstRow = map.h;
    for (let i = 0; i < map.w * map.h && firstRow === map.h; i++)
      if (map.data[i * 4 + 3]! >= MIN_ALPHA) firstRow = Math.floor(i / map.w);
    top = mapTop - (firstRow / map.h) * (mapTop - mapBottom);
    shade = (A, e) => {
      if (e > mapTop) {
        s.fill(0);
        return;
      }
      if (e < mapBottom) {
        s.fill(0);
        s[3] = 1;
        return;
      }
      const x = ((((A - 90 - rotate) / 360) % 1) + 1) % 1;
      sample(map, x * map.w, ((mapTop - e) / (mapTop - mapBottom)) * map.h, true, s);
    };
  } else if (type === 'old_style') {
    const nbSide = num('nbside', 0),
      repeat = num('nb_decor_repeat', 1);
    const shift = num('decor_angle_shift', 0),
      alt = num('decor_alt_angle', 0),
      rotate = num('decor_angle_rotatez', 0);
    const groundShift = num('ground_angle_shift', 0) * DEG,
      groundRotate = num('ground_angle_rotatez', 0) * DEG;
    const calibrated = flag('calibrated'),
      tanMode = flag('tan_mode'),
      groundFirst = flag('draw_ground_first');
    const textures = new Map<string, Image>();
    const sides: { img: Image; tc: number[] }[] = [];
    for (let i = 0; i < nbSide; i++) {
      const [tex, ...tc] = ini[`landscape/side${i}`]!.split(':');
      const file = ini[`landscape/${tex}`]!;
      if (!textures.has(file)) textures.set(file, await image(file));
      sides.push({ img: textures.get(file)!, tc: tc.map(Number) });
    }
    const groundTex = ini['landscape/groundtex'];
    const ground = groundTex && !paintedGround ? await image(groundTex) : undefined;
    const groundTc = (ini['landscape/ground'] ?? 'groundtex:0:0:1:1').split(':').slice(1).map(Number);
    const vshift = calibrated || tanMode ? Math.tan(groundShift) : Math.sin(groundShift);
    const sideT = (e: number) => {
      const t = Math.tan(e * DEG),
        sh = shift * DEG,
        a = alt * DEG;
      if (calibrated) return tanMode ? (t - Math.tan(sh)) / (Math.tan(sh + a) - Math.tan(sh)) : (e - shift) / alt;
      return tanMode ? (t - Math.tan(sh)) / Math.tan(a) : (t - Math.sin(sh)) / Math.sin(a);
    };
    // The top of the sides: t = 1, by bisection (t grows with e).
    let lo = -90,
      hi = 90;
    for (let k = 0; k < 60; k++) {
      const m = (lo + hi) / 2;
      if (sideT(m) < 1) lo = m;
      else hi = m;
    }
    top = hi;
    lo = -90;
    hi = 90;
    for (let k = 0; k < 60; k++) {
      const m = (lo + hi) / 2;
      if (sideT(m) < 0) lo = m;
      else hi = m;
    }
    if (paintedGround) bottom = hi;
    shade = (A, e) => {
      s.fill(0);
      const t = sideT(e);
      if (t >= 0 && t <= 1) {
        const panel = (((((A - 90 - rotate) / 360) % 1) + 1) % 1) * nbSide * repeat;
        const side = sides[Math.floor(panel) % nbSide]!,
          x = panel - Math.floor(panel);
        const [x0, y0, x1, y1] = side.tc as [number, number, number, number];
        sample(side.img, (x0 + x * (x1 - x0)) * side.img.w, (1 - (y0 + t * (y1 - y0))) * side.img.h, false, s);
      }
      g.fill(0);
      const z = Math.sin(e * DEG);
      if (ground && z < 0) {
        const S = -Math.cos(e * DEG) * Math.cos(A * DEG),
          E = Math.cos(e * DEG) * Math.sin(A * DEG);
        const mx = S * Math.cos(groundRotate) + E * Math.sin(groundRotate),
          my = -S * Math.sin(groundRotate) + E * Math.cos(groundRotate);
        const cx = (vshift / z) * mx,
          cy = (vshift / z) * my;
        if (Math.hypot(cx, cy) <= 1) {
          const [u0, v0, u1, v1] = groundTc as [number, number, number, number];
          const u = u0 + ((cx + 1) / 2) * (u1 - u0),
            v = v0 + ((cy + 1) / 2) * (v1 - v0);
          sample(ground, u * ground.w, (1 - v) * ground.h, false, g);
        }
      }
      // Premultiplied "over".
      const [front, back] = groundFirst ? [s, g] : [g, s];
      const keep = 1 - front[3]!;
      for (let c = 0; c < 4; c++) s[c] = front[c]! + keep * back[c]!;
    };
  } else throw new Error(`Unsupported landscape type ${type}`);

  const firstRow = Math.max(0, Math.floor(((90 - Math.min(90, top)) / 180) * H));
  const rows = H - firstRow;
  const albedo = new Float32Array(W * rows * 3),
    coverage = new Float32Array(W * rows);
  for (let y = 0; y < rows; y++) {
    const e = 90 - ((firstRow + y + 0.5) * 180) / H;
    for (let x = 0; x < W; x++) {
      shade(((x + 0.5) / W) * 360, e);
      const o = y * W + x,
        a = s[3]!;
      coverage[o] = a < MIN_ALPHA / 255 ? 0 : Math.min(1, a);
      for (let c = 0; c < 3; c++) albedo[o * 3 + c] = a > 1e-3 ? s[c]! / a : NaN;
    }
  }

  // The land: a flood from every covered pixel below 0° through covered pixels. Covered specks above 0° that it does not reach (stitching
  // debris in the sky) are sky.
  const queue = new Int32Array(W * rows);
  const neighbours = (o: number) => {
    const y = Math.floor(o / W),
      x = o - y * W;
    return [y * W + ((x + 1) % W), y * W + ((x + W - 1) % W), y > 0 ? o - W : -1, y < rows - 1 ? o + W : -1];
  };
  const elevationOf = (y: number) => 90 - ((firstRow + y + 0.5) * 180) / H;
  let head = 0,
    tail = 0,
    specks = 0;
  {
    const land = new Uint8Array(W * rows);
    for (let o = 0; o < W * rows; o++)
      if (coverage[o]! > 0 && elevationOf(Math.floor(o / W)) <= 0) {
        land[o] = 1;
        queue[tail++] = o;
      }
    while (head < tail) {
      const o = queue[head++]!;
      for (const j of neighbours(o))
        if (j >= 0 && !land[j] && coverage[j]! > 0) {
          land[j] = 1;
          queue[tail++] = j;
        }
    }
    for (let o = 0; o < W * rows; o++)
      if (coverage[o]! > 0 && !land[o] && elevationOf(Math.floor(o / W)) > 0) {
        coverage[o] = 0;
        specks++;
      }
  }

  // The sky: a flood from the top of the band through uncovered pixels. Uncovered pixels it does not reach are
  // enclosed by the ground, and below 0° the ground is behind them: holes, coloured from around them.
  const sky = new Uint8Array(W * rows);
  let holes = 0,
    opaque = 0;
  head = tail = 0;
  for (let x = 0; x < W; x++)
    if (coverage[x]! < 0.5) {
      sky[x] = 1;
      queue[tail++] = x;
    }
  while (head < tail) {
    const o = queue[head++]!;
    for (const j of neighbours(o))
      if (j >= 0 && !sky[j] && coverage[j]! < 0.5) {
        sky[j] = 1;
        queue[tail++] = j;
      }
  }
  // Distance from the sky in pixels (up to SKY_EDGE), breadth-first.
  const near = new Uint8Array(W * rows).fill(255);
  head = tail = 0;
  for (let o = 0; o < W * rows; o++)
    if (sky[o]) {
      near[o] = 0;
      queue[tail++] = o;
    }
  while (head < tail) {
    const o = queue[head++]!;
    if (near[o]! >= SKY_EDGE) continue;
    for (const j of neighbours(o))
      if (j >= 0 && near[j]! === 255) {
        near[j] = near[o]! + 1;
        queue[tail++] = j;
      }
  }
  for (let o = 0; o < W * rows; o++) {
    const c = coverage[o]!;
    if (c >= 1 || sky[o]) continue;
    if (c >= 0.5) {
      if (near[o] === 255) {
        coverage[o] = 1;
        opaque++;
      }
      continue;
    }
    if (elevationOf(Math.floor(o / W)) > 0) continue;
    coverage[o] = 1;
    albedo[o * 3] = albedo[o * 3 + 1] = albedo[o * 3 + 2] = NaN;
    holes++;
  }

  // A painted ground: the colour of the sides' lowest degree, per column (median over ±2°), toward the median of all
  // columns at the nadir.
  if (paintedGround) {
    const lowest = Math.floor(((90 - bottom) / 180) * H) - firstRow - 1,
      band = Math.ceil(H / 180);
    const column: number[][] = [];
    for (let x = 0; x < W; x++) {
      const v: number[][] = [[], [], []];
      for (let y = lowest - band; y <= lowest; y++) {
        const o = y * W + x;
        if (coverage[o]! >= 0.99 && Number.isFinite(albedo[o * 3]))
          for (let c = 0; c < 3; c++) v[c]!.push(albedo[o * 3 + c]!);
      }
      column.push(
        v.map((c) => {
          c.sort((a, b) => a - b);
          return c[c.length >> 1] ?? NaN;
        }),
      );
    }
    const span = Math.round((2 / 360) * W);
    const smooth = column.map((_, x) =>
      [0, 1, 2].map((c) => {
        const v: number[] = [];
        for (let d = -span; d <= span; d++) {
          const u = column[(x + d + W) % W]![c]!;
          if (Number.isFinite(u)) v.push(u);
        }
        v.sort((a, b) => a - b);
        return v[v.length >> 1] ?? NaN;
      }),
    );
    const all = [0, 1, 2].map((c) => {
      const v = smooth
        .map((p) => p[c]!)
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      return v[v.length >> 1]!;
    });
    // Deeper below the sides, the mean over a wider span of azimuth (±(2° + 1.5 × depth)): prefix sums, wrapping.
    const prefix = new Float64Array((3 * W + 1) * 3);
    for (let k = 0; k < 3 * W; k++)
      for (let c = 0; c < 3; c++) {
        const u = smooth[k % W]![c]!;
        prefix[(k + 1) * 3 + c] = prefix[k * 3 + c]! + (Number.isFinite(u) ? u : all[c]!);
      }
    // The extension at a depth (degrees) below the sides; within FEATHER above them it is mixed into the photograph.
    const FEATHER = 3;
    const extension = (x: number, depth: number, c: number) => {
      const half = Math.min(W / 2 - 1, Math.round(((2 + 1.5 * Math.max(0, depth)) / 360) * W));
      const mean = (prefix[(x + half + W + 1) * 3 + c]! - prefix[(x - half + W) * 3 + c]!) / (2 * half + 1);
      const f = Math.max(0, depth) / (bottom + 90);
      return mean * (1 - f) + all[c]! * f;
    };
    for (let y = Math.max(0, lowest - Math.ceil((FEATHER / 180) * H)); y < rows; y++) {
      const depth = bottom - elevationOf(y);
      for (let x = 0; x < W; x++) {
        const o = y * W + x;
        const photo = coverage[o]! >= 0.99 && !Number.isNaN(albedo[o * 3]);
        if (y > lowest && photo) continue;
        if (y <= lowest) {
          if (!photo) continue;
          const mix = Math.max(0, 1 + depth / FEATHER);
          for (let c = 0; c < 3; c++) albedo[o * 3 + c] = albedo[o * 3 + c]! * (1 - mix) + extension(x, depth, c) * mix;
          continue;
        }
        coverage[o] = 1;
        for (let c = 0; c < 3; c++) albedo[o * 3 + c] = extension(x, depth, c);
      }
    }
  }

  // The white anchor.
  const lum: number[] = [];
  for (let o = 0; o < W * rows; o += 7) {
    if (coverage[o]! < 0.99 || !Number.isFinite(albedo[o * 3])) continue;
    lum.push(0.2126 * albedo[o * 3]! + 0.7152 * albedo[o * 3 + 1]! + 0.0722 * albedo[o * 3 + 2]!);
  }
  lum.sort((a, b) => a - b);
  const p99 = lum[Math.floor(lum.length * 0.99)]!,
    scale = white / p99;
  for (let i = 0; i < albedo.length; i++) albedo[i]! *= scale;
  // The original sky bleeds into even opaque pixels along the distant shore.
  // Exclude blue/cyan spill from the colour seeds for writeLandscape's dilation.
  // Keep the silhouette, fine branches and the water away from the matte intact.
  for (let o = 0; o < near.length; o++) {
    if (near[o]! > SKY_EDGE || coverage[o]! < 0.99) continue;
    const i = o * 3,
      r = albedo[i]!,
      g = albedo[i + 1]!,
      b = albedo[i + 2]!;
    if (b > 0.85 * g && b > 1.5 * r && b > 0.025) albedo.fill(NaN, i, i + 3);
  }
  console.log(
    `${type}: top ${top.toFixed(2)}°, ${specks} specks in the sky removed, ${holes} hole pixels filled, ${opaque} see-through pixels made opaque; 99 % of the ground at ${p99.toFixed(3)} of white → × ${scale.toFixed(3)}`,
  );
  return { W, firstRow, north: 0, albedo, coverage, whiteScale: Math.round(scale * 1e4) / 1e4 };
}
