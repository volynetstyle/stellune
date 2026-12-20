// CPU reference in a light-aligned orthographic frame. Along the sunward axis u
// the illuminated chord is [-cos(phase) h, h], h = sqrt(1-v²). Integrate
// sin(phase) u + cos(phase) sqrt(h²-u²) exactly along the clipped chord.
// Only the transverse coordinate v = sin(t) requires numerical integration.
export interface Disc {
  r: number;
  x: number;
  y: number;
  phase: number;
  angle: number;
}
const nodes = [0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
const weights = [0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];

export function grid({ r, x, y }: Disc) {
  const left = Math.floor(x - r - 1),
    top = Math.floor(y - r - 1);
  return { left, top, width: Math.ceil(x + r + 1) - left + 1, height: Math.ceil(y + r + 1) - top + 1 };
}

export function oracle(d: Disc, panels: number) {
  const { left, top, width, height } = grid(d);
  const q = new Float64Array(width * height);
  const s = Math.sin(d.phase),
    c = Math.cos(d.phase);
  const a = Math.cos(d.angle),
    b = Math.sin(d.angle);
  const clamp = (x: number) => Math.min(1, Math.max(-1, x));
  function primitive(u: number, h: number) {
    return 0.5 * (s * u * u + c * (u * Math.sqrt(Math.max(0, (h - u) * (h + u))) + h * h * Math.asin(clamp(u / h))));
  }
  for (let p = 0; p < q.length; p++) {
    const x = (left + (p % width) + 0.5 - d.x) / d.r,
      y = (d.y - top - Math.floor(p / width) - 0.5) / d.r;
    const e = 0.5 / d.r;
    if (Math.hypot(Math.max(0, Math.abs(x) - e), Math.max(0, Math.abs(y) - e)) >= 1) continue;
    // A crescent cannot reach a pixel entirely behind the terminator.
    if (
      c < 0 &&
      s * (a * x + b * y + e * (Math.abs(a) + Math.abs(b))) +
        c * Math.sqrt(Math.max(0, 1 - (Math.abs(x) + e) ** 2 - (Math.abs(y) + e) ** 2)) <=
        0
    )
      continue;
    const v = a * y - b * x,
      span = (Math.abs(a) + Math.abs(b)) * e;
    // Split at projected corners so the limiting pixel edge cannot switch inside a panel.
    const middle = Math.abs(Math.abs(a) - Math.abs(b)) * e;
    const cuts = [v - span, v - middle, v + middle, v + span].map((z) => Math.asin(clamp(z)));
    let sum = 0;
    for (let k = 1; k < cuts.length; k++) {
      const step = (cuts[k]! - cuts[k - 1]!) / (2 * panels);
      if (!step) continue;
      for (let j = 0; j < panels; j++)
        for (let i = 0; i < 4; i++)
          for (let sign = -1; sign <= 1; sign += 2) {
            const t = cuts[k - 1]! + step * (2 * j + 1 + sign * nodes[i]!);
            const h = Math.cos(t),
              z = Math.sin(t);
            let lo = -c * h,
              hi = h;
            // x = a u - b v, y = b u + a v. A parallel edge is already handled by cuts.
            if (Math.abs(a) > 1e-14) {
              const m = (x + b * z) / a,
                w = e / Math.abs(a);
              lo = Math.max(lo, m - w);
              hi = Math.min(hi, m + w);
            }
            if (Math.abs(b) > 1e-14) {
              const m = (y - a * z) / b,
                w = e / Math.abs(b);
              lo = Math.max(lo, m - w);
              hi = Math.min(hi, m + w);
            }
            if (hi > lo) sum += step * weights[i]! * h * (primitive(hi, h) - primitive(lo, h));
          }
    }
    q[p] = Math.max(0, sum);
  }
  return { width, height, channels: 1, q };
}
