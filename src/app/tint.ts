// How a name looks: near-white text that carries a trace of its object's own colour, and no more ink than reading takes.
//
// The colour comes from the source's spectrum, before the eye, the glare and the tone curve: the middle of a bright
// star is white on screen whatever its class. Brightness is never the object's: it follows the contrast with the sky
// measured behind the text (src/render/backdrop.ts).
import { DEG, mul } from '../astro/vec.ts';
import { BAND_CENTRE_NM, CIE_X, CIE_Y, CIE_Z } from '../physics/spectralData.ts';
import { XYZ_TO_SRGB } from '../render/display.ts';

export type Colour = readonly [number, number, number];

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const luma = (c: Colour) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

const WHITE: Colour = [1, 1, 1];
/** The encoded luma of every name at full strength. */
export const TEXT = 0.92;

/** The colour of a spectrum (16 bands, any scale) as encoded sRGB, its largest channel 1. */
export function hueOf(spectrum: ArrayLike<number>): Colour {
  const sum = (weights: readonly number[]) => weights.reduce((s, w, i) => s + w * spectrum[i]!, 0);
  const rgb = mul(XYZ_TO_SRGB, [sum(CIE_X), sum(CIE_Y), sum(CIE_Z)]);
  const top = Math.max(...rgb);
  return top > 0 ? [encode(clamp(rgb[0] / top)), encode(clamp(rgb[1] / top)), encode(clamp(rgb[2] / top))] : WHITE;
}
/** B(λ, T) relative to 2hc² / (550 nm)⁵, as planckRelative in common.wgsl. */
const planck = (nm: number, kelvin: number) => (nm / 550) ** -5 / Math.expm1(Math.min(14387768.8 / (nm * kelvin), 80));
/** A star's colour: the black body of its temperature, as points.wgsl draws it. */
export const starHue = (kelvin: number) => hueOf(BAND_CENTRE_NM.map((nm) => planck(nm, kelvin)));

/**
 * How much of the object's colour its name carries. It grows as the view closes in on the object, and fades with the
 * cones' share of vision (MES2 m), except for what is bright enough for the cones by itself.
 */
export function saturation(fov: number, cones: number, magnitude: number) {
  const near = clamp(Math.log((60 * DEG) / fov) / Math.log(60));
  const bright = clamp((4.5 - magnitude) / 4);
  return (0.18 + 0.17 * near) * (cones + (1 - cones) * bright);
}

/** Text in a share `s` of a hue, at the luma of all text. */
export function tint(hue: Colour, s: number): string {
  const mixed = hue.map((v) => 1 + (v - 1) * s) as unknown as Colour;
  const k = TEXT / luma(mixed);
  return `rgb(${mixed.map((v) => Math.round(255 * clamp(v * k))).join(' ')})`;
}

/** How visible an object of this magnitude is to an eye adapted to `adapted` cd/m², through a field this wide: 0…1. */
export function evidence(magnitude: number, adapted: number, fov: number) {
  // V = 1 goes at 3 cd/m². A narrower field spreads the sky's light, not the star's.
  const limit = 3 * 10 ** (-0.4 * (magnitude - 1)) * Math.max(1, ((60 * DEG) / fov) ** 2);
  return clamp(Math.log10(limit / Math.max(adapted, 1e-9)));
}

/** Contrast of two encoded lumas (WCAG 2). */
export const contrast = (a: number, b: number) => (linear(Math.max(a, b)) + 0.05) / (linear(Math.min(a, b)) + 0.05);

const MOST = 0.95, HALO = 0.6;
/**
 * The least opacity that reads at `target` contrast over a sky of encoded luma `sky`, into out[0]. Only where full
 * text is not enough does out[1], a thin dark edge, make up the rest.
 */
export function inkInto(out: [number, number], sky: number, target: number) {
  const needed = encode(target * (linear(clamp(sky)) + 0.05) - 0.05);
  const alpha = sky < TEXT ? Math.max(0, (needed - sky) / (TEXT - sky)) : 1;
  out[0] = Math.min(MOST, alpha);
  out[1] = 0;
  if (alpha > MOST) {
    const shown = sky + MOST * (TEXT - sky);
    const under = encode(Math.max(0, (linear(clamp(shown)) + 0.05) / target - 0.05));
    out[1] = Math.max(0, Math.min(HALO, 1 - under / sky));
  }
  return out;
}
