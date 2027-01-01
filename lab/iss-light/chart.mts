// The plain figures of the report as SVG, on white.
type Colour = 'blue' | 'orange' | 'aqua' | 'grey';
const INK: Record<Colour, string> = { blue: '#257de0', orange: '#f47230', aqua: '#00b894', grey: '#9a9a9a' };
export type Mark =
  | { kind: 'line'; colour: Colour; width: number; dash?: boolean; opacity?: number; points: [number, number][] }
  | { kind: 'points'; colour: Colour; points: [number, number][] }
  | { kind: 'area'; colour: Colour; opacity: number; points: [number, number, number][] }
  | { kind: 'bar'; colour: Colour; points: [number, number][]; label: string };
export interface Chart {
  title: string;
  note: string;
  x: string;
  y: string;
  /** Lower left and upper right of the plot; either may be turned about. */
  from: [number, number];
  to: [number, number];
  rows?: string[];
  marks: Mark[];
  legend: [Colour, string][];
}
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
function ticks(a: number, b: number) {
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)],
    rough = (hi - lo) / 6,
    ten = 10 ** Math.floor(Math.log10(rough)),
    step = [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= rough)!,
    out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
}
export function chart({ title, note, x, y, from, to, rows, marks, legend }: Chart): string {
  const W = 760,
    H = rows ? 110 + rows.length * 26 : 460,
    L = rows ? 240 : 64,
    R = W - 24,
    T = legend.length ? 88 : 64,
    B = H - 48;
  const X = (v: number) => Number((L + ((v - from[0]) / (to[0] - from[0])) * (R - L)).toFixed(1)),
    Y = (v: number) => Number((B + ((v - from[1]) / (to[1] - from[1])) * (T - B)).toFixed(1)),
    say = (v: number) => String(v).replace('-', '−');
  const s = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif" font-size="12" fill="#666666">`,
    `<title>${esc(title)}</title><rect width="${W}" height="${H}" fill="#ffffff"/><clipPath id="p"><rect x="${L}" y="${T}" width="${R - L}" height="${B - T}"/></clipPath>`,
    `<text x="20" y="28" font-size="16" font-weight="600" fill="#191919">${esc(title)}</text><text x="20" y="47">${esc(note)}</text>`,
  ];
  let at = 20;
  for (const [colour, name] of legend) {
    s.push(`<rect x="${at}" y="62" width="14" height="4" y2="0" rx="2" fill="${INK[colour]}"/><text x="${at + 20}" y="68">${esc(name)}</text>`.replace(' y2="0"', ''));
    at += 44 + name.length * 6.6;
  }
  for (const v of ticks(from[0], to[0])) s.push(`<path d="M${X(v)} ${T}V${B}" stroke="#e7e7e7"/><text x="${X(v)}" y="${B + 18}" text-anchor="middle">${say(v)}</text>`);
  if (rows) rows.forEach((r, i) => s.push(`<text x="${L - 10}" y="${Y(i + 0.5) + 4}" text-anchor="end">${esc(r)}</text>`));
  else for (const v of ticks(from[1], to[1])) s.push(`<path d="M${L} ${Y(v)}H${R}" stroke="#e7e7e7"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${say(v)}</text>`);
  s.push(`<text x="${(L + R) / 2}" y="${H - 10}" text-anchor="middle">${esc(x)}</text>`);
  if (y) s.push(`<text transform="translate(16 ${(T + B) / 2}) rotate(-90)" text-anchor="middle">${esc(y)}</text>`);
  s.push('<g clip-path="url(#p)">');
  for (const m of marks) {
    const c = INK[m.colour],
      fine = m.kind === 'area' ? m.points.filter((p) => p.every(Number.isFinite)) : (m.points as [number, number][]).filter((p) => p.every(Number.isFinite));
    if (!fine.length) continue;
    if (m.kind === 'line') s.push(`<polyline points="${fine.map((p) => `${X(p[0])},${Y(p[1]!)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="${m.width}" stroke-linejoin="round" stroke-linecap="round"${m.dash ? ' stroke-dasharray="6 5"' : ''}${m.opacity ? ` opacity="${m.opacity}"` : ''}/>`);
    else if (m.kind === 'points') s.push(...fine.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1]!)}" r="4.5" fill="${c}" stroke="#ffffff" stroke-width="1.5"/>`));
    else if (m.kind === 'area') s.push(`<polygon points="${[...fine.map((p) => `${X(p[0])},${Y(p[1]!)}`), ...[...fine].reverse().map((p) => `${X(p[0])},${Y(p[2]!)}`)].join(' ')}" fill="${c}" opacity="${m.opacity}"/>`);
    else {
      const [v, i] = m.points[0]!,
        top = Y(i) + 4;
      s.push(`<rect x="${L}" y="${top}" width="${Math.max(2, X(v) - L)}" height="18" rx="3" fill="${c}"/><text x="${X(v) + 6}" y="${top + 13}" fill="#191919">${m.label}</text>`);
    }
  }
  s.push('</g></svg>');
  return s.join('\n');
}
