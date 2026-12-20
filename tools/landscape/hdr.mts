// A photographed landscape with its sky, as a Radiance HDR: the sky is cut out by brightness, north comes from the
// stars in the photograph and the albedo from the photograph's own sky (tools/build-landscape.mts).
//
// 1. Sky and ground. Sky light is several times brighter than the ground in this photograph. The sky is what a flood
//    from the zenith reaches through pixels brighter than a local threshold; the ground is what a flood from the
//    nadir reaches through the rest. Near their boundary coverage is the matte α = (S − L)/(S − G) between the local
//    sky level S and a high ground level G (bright rocks stay opaque); elsewhere α is 1 or 0.
// 2. North. Stars in the photograph are matched to the star survey (public/data/sky): a vote over sidereal time
//    and azimuth offset, then a least-squares fit of the offset, the sidereal time and a level error. Columns are
//    rotated so that u = 0 is true north and u grows toward the east.
// 3. Albedo. The photograph's own sky is the light the ground was seen in: its irradiance on a horizontal surface,
//    E = ∫ L cos θ dΩ over the upper hemisphere of the same image, per channel. A Lambertian ground of albedo a
//    has radiance a·E/π, so a = π·L/E. Shading by the ground's own relief (hollows, faces turned away from the open
//    sky) stays in the albedo, as it would under any diffuse light.
import { writeFileSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import type { Band } from './output.mts';
import { readRecords, tilePath, type SurveyManifest } from '../../src/astro/survey.ts';

const DEG = Math.PI / 180;

export async function fromHdr(
  bytes: Uint8Array,
  SITE: { latitude: number; longitude: number },
  TAKEN: number,
  skyPath: string,
  debug?: string,
): Promise<Band> {
  function decodeRGBE(data: Uint8Array) {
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

  const { W, H, rgb } = decodeRGBE(bytes);
  const N = W * H;
  const elevationOf = (y: number) => 90 - ((y + 0.5) * 180) / H; // degrees, row centre
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = 0.2126 * rgb[3 * i]! + 0.7152 * rgb[3 * i + 1]! + 0.0722 * rgb[3 * i + 2]!;
  console.log(`decoded ${W} × ${H}`);

  // 3 × 3 box blur (wrapping in azimuth): the matte and the star search work on it, the albedo on the original.
  const Lb = new Float32Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(H - 1, Math.max(0, y + dy)) * W;
        for (let dx = -1; dx <= 1; dx++) s += L[yy + ((x + dx + W) % W)]!;
      }
      Lb[y * W + x] = s / 9;
    }

  const median = (v: number[]) => {
    if (!v.length) return NaN;
    v.sort((a, b) => a - b);
    return v[v.length >> 1]!;
  };

  // ---------------------------------------------------------------- 1. sky and ground
  // Local levels on a grid of cells: the median of the pixels that are clearly sky (> SKY_MIN) and clearly ground
  // (< GROUND_MAX), filled into empty cells from the nearest valid cell in the same column of cells.
  const CELL_X = 64,
    CELL_Y = 32;
  const GX = W / CELL_X,
    GY = H / CELL_Y;
  function levelGrid(take: (i: number) => boolean, fillDown: boolean, quantile = 0.5) {
    const grid = new Float32Array(GX * GY).fill(NaN);
    for (let cy = 0; cy < GY; cy++)
      for (let cx = 0; cx < GX; cx++) {
        const v: number[] = [];
        for (let y = cy * CELL_Y; y < (cy + 1) * CELL_Y; y++)
          for (let x = cx * CELL_X; x < (cx + 1) * CELL_X; x++) if (take(y * W + x)) v.push(Lb[y * W + x]!);
        if (v.length >= (CELL_X * CELL_Y) / 10) {
          v.sort((a, b) => a - b);
          grid[cy * GX + cx] = v[Math.floor(quantile * (v.length - 1))]!;
        }
      }
    for (let cx = 0; cx < GX; cx++) {
      const order = fillDown ? [...Array(GY).keys()] : [...Array(GY).keys()].reverse();
      let last = NaN;
      for (const cy of order) {
        const g = grid[cy * GX + cx]!;
        if (Number.isNaN(g)) grid[cy * GX + cx] = last;
        else last = g;
      }
      last = NaN;
      for (const cy of [...order].reverse()) {
        const g = grid[cy * GX + cx]!;
        if (Number.isNaN(g)) grid[cy * GX + cx] = last;
        else last = g;
      }
    }
    return (x: number, y: number) => {
      const gx = (x + 0.5) / CELL_X - 0.5,
        gy = Math.min(GY - 1, Math.max(0, (y + 0.5) / CELL_Y - 0.5));
      const x0 = Math.floor(gx),
        y0 = Math.floor(gy),
        fx = gx - x0,
        fy = gy - y0;
      const at = (cx: number, cy: number) => grid[Math.min(GY - 1, cy) * GX + ((cx + GX) % GX)]!;
      return (
        (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) +
        (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
      );
    };
  }
  // Starting levels from the image itself: the sky is the bright mode above the horizon, the ground the dark mode below.
  const upper: number[] = [],
    lower: number[] = [];
  for (let k = 0; k < 400000; k++) {
    const i = Math.floor((k / 400000) * N),
      e = elevationOf(Math.floor(i / W));
    if (e > 30) upper.push(Lb[i]!);
    else if (e < -10) lower.push(Lb[i]!);
  }
  const skyTypical = median(upper),
    groundTypical = median(lower);
  const SKY_MIN = 0.6 * skyTypical,
    GROUND_MAX = 2 * groundTypical;
  console.log(
    `levels: sky ${skyTypical.toPrecision(3)}, ground ${groundTypical.toPrecision(3)} (ratio ${(skyTypical / groundTypical).toFixed(1)})`,
  );
  if (skyTypical < 3 * groundTypical) throw new Error('Sky and ground are not separable by brightness');
  let skyLevel = levelGrid((i) => Lb[i]! > SKY_MIN, true);
  let groundLevel = levelGrid((i) => Lb[i]! < GROUND_MAX, false);

  // Floods. Brightness threshold halfway (geometrically) between the local levels.
  const SKY = 1,
    GROUND = 2;
  const label = new Uint8Array(N);
  const bright = new Uint8Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      bright[y * W + x] = Lb[y * W + x]! > Math.sqrt(skyLevel(x, y) * groundLevel(x, y)) ? 1 : 0;
  const queue = new Int32Array(N);
  function flood(seedRow: number, passable: (i: number) => boolean, mark: number) {
    let head = 0,
      tail = 0;
    for (let x = 0; x < W; x++) {
      const i = seedRow * W + x;
      if (passable(i) && !label[i]) {
        label[i] = mark;
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const i = queue[head++]!,
        y = Math.floor(i / W),
        x = i - y * W;
      const next = [y * W + ((x + 1) % W), y * W + ((x + W - 1) % W), y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of next)
        if (j >= 0 && !label[j] && passable(j)) {
          label[j] = mark;
          queue[tail++] = j;
        }
    }
  }
  flood(0, (i) => bright[i] === 1, SKY);
  flood(H - 1, (i) => label[i] !== SKY, GROUND);
  // Regions enclosed by the ground: sky seen through a closed loop of branches is sky-bright; rocks are not.
  let enclosedSky = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (label[i] === GROUND && bright[i] && Lb[i]! > 0.7 * skyLevel(x, y)) {
        label[i] = SKY;
        enclosedSky++;
      } else if (!label[i]) label[i] = SKY; // dark specks inside the sky
    }
  skyLevel = levelGrid((i) => label[i] === SKY, true);
  // The ground level of the matte is the 90th percentile of the local ground: the bright rocks stay opaque.
  groundLevel = levelGrid((i) => label[i] === GROUND, false, 0.9);

  // Coverage: the matte within MATTE px of the boundary (sky through branches is mixed into pixels several px inside
  // the outline), 0 or 1 elsewhere.
  const MATTE = 8;
  const alpha = new Float32Array(N);
  let edge = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let mixed = false;
      for (let dy = -MATTE; dy <= MATTE && !mixed; dy += 2) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -MATTE; dx <= MATTE; dx += 2)
          if (label[yy * W + ((x + dx + W) % W)] !== label[i]) {
            mixed = true;
            break;
          }
      }
      if (mixed && label[i] === SKY) {
        // On the sky side only the 2 px next to the outline can hold ground.
        mixed = false;
        for (let dy = -2; dy <= 2 && !mixed; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -2; dx <= 2; dx++)
            if (label[yy * W + ((x + dx + W) % W)] !== label[i]) {
              mixed = true;
              break;
            }
        }
      }
      if (!mixed) {
        alpha[i] = label[i] === GROUND ? 1 : 0;
        continue;
      }
      const s = skyLevel(x, y),
        g = groundLevel(x, y);
      alpha[i] = Math.min(1, Math.max(0, (s - Lb[i]!) / Math.max(s - g, 1e-9)));
      edge++;
    }
  console.log(`segmentation: ${edge} edge pixels, ${enclosedSky} enclosed sky pixels`);

  // The horizon: the highest elevation each column covers.
  const columnTop = new Float32Array(W).fill(-90);
  for (let x = 0; x < W; x++)
    for (let y = 0; y < H; y++)
      if (alpha[y * W + x]! > 0) {
        // The top edge of the pixel.
        columnTop[x] = 90 - (y * 180) / H;
        break;
      }
  let maxTop = -90,
    minTop = 90;
  for (const t of columnTop) {
    maxTop = Math.max(maxTop, t);
    minTop = Math.min(minTop, t);
  }
  console.log(`horizon: ${minTop.toFixed(2)}° … ${maxTop.toFixed(2)}°`);

  // ---------------------------------------------------------------- 2. north from the stars
  interface Star {
    az: number;
    el: number;
    flux: number;
  }
  const detected: Star[] = [];
  for (let y = 2; y < H - 2; y++) {
    const e = elevationOf(y);
    if (e < 8 || e > 70) continue;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (label[i] !== SKY || alpha[i]! > 0) continue;
      const v = Lb[i]!,
        s = skyLevel(x, y);
      if (v < 1.6 * s) continue;
      let peak = true,
        flux = 0,
        cx = 0,
        cy = 0;
      for (let dy = -2; dy <= 2 && peak; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const j = (y + dy) * W + ((x + dx + W) % W);
          if ((dx || dy) && Lb[j]! > v) {
            peak = false;
            break;
          }
          const f = Math.max(0, L[j]! - s);
          flux += f;
          cx += f * dx;
          cy += f * dy;
        }
      if (!peak || flux <= 0) continue;
      detected.push({
        az: (((x + 0.5 + cx / flux) / W) * 360 + 360) % 360,
        el: 90 - ((y + 0.5 + cy / flux) * 180) / H,
        flux: flux * Math.cos(e * DEG),
      });
    }
  }
  detected.sort((a, b) => b.flux - a.flux);
  const stars = detected.slice(0, 600);
  console.log(`stars: ${detected.length} peaks, using the ${stars.length} brightest`);

  // Catalogue, V < 5, precessed from J2000 to the photograph's epoch (IAU 1976: up to 0.13° in declination by
  // 2023). Nutation, aberration and proper motion stay below 0.01°.
  const catalog: { ra: number; dec: number }[] = [];
  {
    // The survey's brightest level holds every star with V < 6 (src/astro/survey.ts).
    const level = (JSON.parse(readFileSync(`${skyPath}stars.json`, 'utf8')) as SurveyManifest).levels[0]!;
    if (level.maxV < 5) throw new Error('The first survey level stops before V 5');
    const body = new Float32Array(level.count * 9);
    for (const [pixel, first, count] of level.tiles) {
      const buf = readFileSync(`${skyPath}${tilePath(level.order, pixel)}`);
      body.set(
        readRecords(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) as ArrayBuffer, count),
        first * 9,
      );
    }
    const t = (TAKEN / 86400000 + 2440587.5 - 2451545) / 36525,
      as = DEG / 3600;
    const zeta = (2306.2181 * t + 0.30188 * t * t) * as,
      z = (2306.2181 * t + 1.09468 * t * t) * as,
      th = (2004.3109 * t - 0.42665 * t * t) * as;
    const rz = (a: number, [x, y, w]: number[]) => [
      x! * Math.cos(a) - y! * Math.sin(a),
      x! * Math.sin(a) + y! * Math.cos(a),
      w!,
    ];
    const ry = (a: number, [x, y, w]: number[]) => [
      x! * Math.cos(a) - w! * Math.sin(a),
      y!,
      x! * Math.sin(a) + w! * Math.cos(a),
    ];
    for (let k = 0; k < level.count; k++) {
      if (body[k * 9 + 7]! >= 5) continue;
      const [x, y, w] = rz(z, ry(th, rz(zeta, [body[k * 9]!, body[k * 9 + 1]!, body[k * 9 + 2]!]))) as [
        number,
        number,
        number,
      ];
      catalog.push({ ra: Math.atan2(y, x), dec: Math.asin(Math.max(-1, Math.min(1, w))) });
    }
  }
  const lat = SITE.latitude * DEG;
  /** Apparent (refracted, Bennett 1982) elevation and azimuth from north toward east, degrees, at sidereal time θ (deg). */
  function altAz(ra: number, dec: number, theta: number) {
    const h = theta * DEG - ra;
    const z = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
    const east = -Math.cos(dec) * Math.sin(h);
    const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(h);
    const el = Math.asin(z) / DEG;
    const refraction = el > -1 ? 1 / Math.tan((el + 7.31 / (el + 4.4)) * DEG) / 60 : 0;
    return { el: el + refraction, az: (((Math.atan2(east, north) / DEG) % 360) + 360) % 360 };
  }
  // Vote: for each sidereal time, pairs of a detected and a catalogue star at the same elevation vote for the azimuth
  // offset az_true − az_image (or az_true + az_image if the image were mirrored).
  let best = { score: 0, theta: 0, offset: 0, mirror: false };
  const bins = new Float32Array(3600);
  for (let theta = 0; theta < 360; theta += 0.25) {
    const sky = catalog
      .map((c) => altAz(c.ra, c.dec, theta))
      .filter((s) => s.el > 6 && s.el < 72)
      .sort((a, b) => a.el - b.el);
    for (const mirror of [false, true]) {
      bins.fill(0);
      for (const d of stars) {
        let lo = 0,
          hi = sky.length;
        while (lo < hi) {
          const m = (lo + hi) >> 1;
          if (sky[m]!.el < d.el - 0.15) lo = m + 1;
          else hi = m;
        }
        for (let k = lo; k < sky.length && sky[k]!.el <= d.el + 0.15; k++) {
          const o = (((mirror ? sky[k]!.az + d.az : sky[k]!.az - d.az) % 360) + 360) % 360;
          bins[Math.floor(o * 10) % 3600]!++;
        }
      }
      for (let b = 0; b < 3600; b++) {
        const score = bins[(b + 3599) % 3600]! + bins[b]! + bins[(b + 1) % 3600]!;
        if (score > best.score) best = { score, theta, offset: (b + 0.5) / 10, mirror };
      }
    }
  }
  console.log(
    `vote: θ ${best.theta}°, offset ${best.offset.toFixed(1)}°, ${best.mirror ? 'mirrored' : 'direct'}, ${best.score} votes`,
  );

  // Least squares, matching each detected star to the nearest catalogue star, for the azimuth offset, one sidereal time
  // and a level error about the east–west axis. A level error about the north–south axis cannot be told from a change
  // of sidereal time (a turn about the pole is a turn about the zenith plus one about that axis, here in the ratio
  // sin 29.7° : cos 29.7°); a tilt τ about it would move the fitted north by τ·tan 29.7°. Stars trail by about a pixel
  // in the exposures, and the sky is stitched from several: the residual includes both.
  const unit = (az: number, el: number) => [
    Math.sin(az * DEG) * Math.cos(el * DEG),
    Math.cos(az * DEG) * Math.cos(el * DEG),
    Math.sin(el * DEG),
  ];
  /** A catalogue star in the image frame under [offset, θ, tilt about east] (degrees). */
  const toImage = (ra: number, dec: number, p: number[]) => {
    const s = altAz(ra, dec, p[1]!);
    const [x, y, z] = unit(s.az, s.el) as [number, number, number],
      t = p[2]! * DEG;
    const v = [x, y * Math.cos(t) - z * Math.sin(t), y * Math.sin(t) + z * Math.cos(t)];
    const az = Math.atan2(v[0]!, v[1]!) / DEG,
      el = Math.asin(Math.max(-1, Math.min(1, v[2]!))) / DEG;
    return unit(best.mirror ? p[0]! - az : az - p[0]!, el);
  };
  let params = [best.offset, best.theta, 0];
  let pairs: { d: number[]; ra: number; dec: number }[] = [];
  const residuals = (p: number[]) =>
    pairs.flatMap(({ d, ra, dec }) => {
      const q = toImage(ra, dec, p);
      return [d[0]! - q[0]!, d[1]! - q[1]!, d[2]! - q[2]!];
    });
  function solve(A: number[][], g: number[]) {
    const n = g.length,
      M = A.map((row, i) => [...row, g[i]!]);
    for (let c = 0; c < n; c++) {
      let pivot = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[pivot]![c]!)) pivot = r;
      [M[c], M[pivot]] = [M[pivot]!, M[c]!];
      for (let r = 0; r < n; r++)
        if (r !== c) {
          const f = M[r]![c]! / M[c]![c]!;
          for (let q = c; q <= n; q++) M[r]![q]! -= f * M[c]![q]!;
        }
    }
    return M.map((row, i) => row[n]! / row[i]!);
  }
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
  let covariance: number[] = [];
  for (let iteration = 0; iteration < 10; iteration++) {
    const window = iteration < 4 ? 0.6 : 0.25;
    const predicted = catalog
      .map((c) => ({ c, q: toImage(c.ra, c.dec, params) }))
      .filter((x) => x.q[2]! > Math.sin(4 * DEG));
    pairs = [];
    for (const d of stars) {
      const dv = unit(d.az, d.el);
      let nearest = Infinity,
        match: (typeof predicted)[number] | undefined;
      for (const x of predicted) {
        const dist = Math.hypot(dv[0]! - x.q[0]!, dv[1]! - x.q[1]!, dv[2]! - x.q[2]!);
        if (dist < nearest) {
          nearest = dist;
          match = x;
        }
      }
      if (match && nearest < window * DEG) pairs.push({ d: dv, ra: match.c.ra, dec: match.c.dec });
    }
    for (let step = 0; step < 3; step++) {
      const r0 = residuals(params);
      const J = params.map((_, j) => {
        const q = [...params];
        q[j]! += 1e-3;
        return residuals(q).map((r, i) => (r - r0[i]!) / 1e-3);
      });
      const A = J.map((a) => J.map((b) => dot(a, b)));
      const delta = solve(
        A,
        J.map((a) => -dot(a, r0)),
      );
      params = params.map((v, i) => v + delta[i]!);
      // Standard errors from the scatter: σ² (JᵀJ)⁻¹, σ² per residual component.
      const r1 = residuals(params),
        sigma2 = dot(r1, r1) / Math.max(1, r1.length - params.length);
      covariance = params.map(
        (_, i) =>
          solve(
            A,
            params.map((__, j) => (i === j ? 1 : 0)),
          )[i]! * sigma2,
      );
    }
  }
  // The formal error assumes independent residuals; the stitched sky is warped by sector. The jackknife over 30°
  // sectors says how far north depends on which part of the sky is trusted.
  const imageAz = (d: number[]) => (Math.atan2(d[0]!, d[1]!) / DEG + 360) % 360;
  const sectorsUsed = [...new Set(pairs.map((p) => Math.floor(imageAz(p.d) / 30)))];
  const all = pairs,
    leaveOut: number[] = [];
  for (const k of sectorsUsed) {
    pairs = all.filter((p) => Math.floor(imageAz(p.d) / 30) !== k);
    let q = [...params];
    for (let step = 0; step < 4; step++) {
      const r0 = residuals(q);
      const J = q.map((_, j) => {
        const t = [...q];
        t[j]! += 1e-3;
        return residuals(t).map((r, i) => (r - r0[i]!) / 1e-3);
      });
      const delta = solve(
        J.map((a) => J.map((b) => dot(a, b))),
        J.map((a) => -dot(a, r0)),
      );
      q = q.map((v, i) => v + delta[i]!);
    }
    leaveOut.push(q[0]!);
  }
  pairs = all;
  const meanLeaveOut = leaveOut.reduce((s, v) => s + v, 0) / leaveOut.length;
  const northError = Math.sqrt(
    ((leaveOut.length - 1) / leaveOut.length) * leaveOut.reduce((s, v) => s + (v - meanLeaveOut) ** 2, 0),
  );
  const angularResiduals = pairs.map(({ d, ra, dec }) => {
    const q = toImage(ra, dec, params);
    return Math.hypot(d[0]! - q[0]!, d[1]! - q[1]!, d[2]! - q[2]!) / DEG;
  });
  const rms = Math.sqrt(angularResiduals.reduce((s, v) => s + v * v, 0) / pairs.length);
  const [offset, theta, tilt] = params as [number, number, number];
  const [offsetError, thetaError, tiltError] = covariance.map(Math.sqrt) as [number, number, number];
  console.log(
    `north: offset ${offset.toFixed(3)} ± ${offsetError.toFixed(3)}°, θ ${theta.toFixed(2)} ± ${thetaError.toFixed(2)}°, ` +
      `level error ${tilt.toFixed(3)} ± ${tiltError.toFixed(3)}° about east; ${pairs.length} of ${stars.length} stars, rms ${(rms * 3600).toFixed(0)}″`,
  );
  console.log(`  north by jackknife over ${sectorsUsed.length} sectors: ± ${northError.toFixed(3)}°`);
  for (let k = 0; k < 12; k++) {
    const r = angularResiduals.filter((_, i) => Math.floor(imageAz(pairs[i]!.d) / 30) === k);
    if (r.length)
      console.log(
        `  image azimuth ${k * 30}–${k * 30 + 30}°: ${r.length} stars, rms ${(Math.sqrt(r.reduce((s, v) => s + v * v, 0) / r.length) * 3600).toFixed(0)}″`,
      );
  }
  // The stated time of the photograph (GMST, IAU 1982, to ~0.1°), for comparison only.
  const jd = TAKEN / 86400000 + 2440587.5,
    T = (jd - 2451545) / 36525;
  const lst =
    (((280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * T * T + SITE.longitude) % 360) + 360) % 360;
  console.log(
    `sidereal time at the stated time ${lst.toFixed(2)}°: the stars say ${((((((theta - lst) % 360) + 540) % 360) - 180) / 15) * 60} min from it`,
  );
  if (debug) {
    // The sky from 5° to 65°, halved: detected stars green, catalogue stars red, matches joined in yellow.
    const x0 = 0,
      y0 = Math.floor(((90 - 65) / 180) * H),
      y1 = Math.floor(((90 - 5) / 180) * H),
      dw = W / 2,
      dh = ((y1 - y0) / 2) | 0;
    const img = Buffer.alloc(dw * dh * 3);
    for (let y = 0; y < dh; y++)
      for (let x = 0; x < dw; x++) {
        const v = Math.min(255, Math.round(255 * Math.sqrt(L[(y0 + 2 * y) * W + x0 + 2 * x]! / (3 * skyTypical))));
        img.fill(v, (y * dw + x) * 3, (y * dw + x) * 3 + 3);
      }
    const mark = (az: number, el: number, colour: number[], r: number) => {
      const cx = Math.round(((((az % 360) + 360) % 360) / 360) * dw),
        cy = Math.round((((90 - el) / 180) * H - y0) / 2);
      for (let a = 0; a < 24; a++) {
        const px = cx + Math.round(r * Math.cos((a / 24) * 2 * Math.PI)),
          py = cy + Math.round(r * Math.sin((a / 24) * 2 * Math.PI));
        if (px >= 0 && px < dw && py >= 0 && py < dh) img.set(colour, (py * dw + px) * 3);
      }
    };
    for (const d of stars) mark(d.az, d.el, [0, 255, 0], 4);
    for (const c of catalog) {
      const q = toImage(c.ra, c.dec, params);
      mark(Math.atan2(q[0]!, q[1]!) / DEG, Math.asin(q[2]!) / DEG, [255, 0, 0], 7);
    }
    await sharp(img, { raw: { width: dw, height: dh, channels: 3 } })
      .png()
      .toFile(`${debug}/stars.png`);
    writeFileSync(
      `${debug}/fit.json`,
      JSON.stringify(
        pairs.map(({ d, ra, dec }) => {
          const q = toImage(ra, dec, params);
          const az = (v: number[]) => (Math.atan2(v[0]!, v[1]!) / DEG + 360) % 360,
            el = (v: number[]) => Math.asin(v[2]!) / DEG;
          return {
            az: az(d),
            el: el(d),
            dAz: (((az(d) - az(q) + 540) % 360) - 180) * Math.cos(el(d) * DEG),
            dEl: el(d) - el(q),
          };
        }),
      ),
    );
  }
  if (pairs.length < 150 || northError > 0.2) throw new Error('The star fit is not reliable');

  // ---------------------------------------------------------------- 3. albedo
  // Irradiance on a horizontal surface at the camera, per channel, from the whole upper hemisphere of the image.
  const E = [0, 0, 0];
  for (let y = 0; y < H / 2; y++) {
    const e = elevationOf(y) * DEG;
    const w = Math.sin(e) * Math.cos(e) * (Math.PI / H) * ((2 * Math.PI) / W); // cos θ · dΩ
    for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) E[c]! += rgb[(y * W + x) * 3 + c]! * w;
  }
  console.log(`irradiance on the ground (image units): ${E.map((v) => v.toPrecision(4)).join(', ')}`);

  // The rows that can be covered: from just above the highest horizon to the nadir (output.mts trims the band).
  const startRow = Math.floor(((90 - Math.min(90, maxTop + 0.2)) / 180) * H);
  const rows = H - startRow;
  const shift = Math.round((offset / 360) * W); // image columns → columns from true north
  const residualOffset = offset - (shift * 360) / W;
  const albedo = new Float32Array(W * rows * 3);
  const coverage = new Float32Array(W * rows);
  for (let y = 0; y < rows; y++)
    for (let j = 0; j < W; j++) {
      // Column j is azimuth (j + 0.5)/W·360 from north: image azimuth az − offset (direct) or offset − az (mirrored).
      const x = best.mirror ? (((shift - j - 1) % W) + W) % W : (((j - shift) % W) + W) % W;
      const i = (startRow + y) * W + x,
        o = y * W + j;
      coverage[o] = alpha[i]!;
      for (let c = 0; c < 3; c++) albedo[o * 3 + c] = Math.min(1, (Math.PI * rgb[i * 3 + c]!) / E[c]!);
    }
  return {
    W,
    firstRow: startRow,
    north: residualOffset,
    albedo,
    coverage,
    fit: {
      stars: pairs.length,
      rmsArcsec: Math.round(rms * 3600),
      northError: Math.round(northError * 1e3) / 1e3,
      levelError: Math.round(tilt * 1e3) / 1e3,
      siderealTime: Math.round(theta * 100) / 100,
    },
  };
}
