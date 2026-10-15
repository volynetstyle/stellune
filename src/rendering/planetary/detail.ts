/** Physical projected radius, in framebuffer pixels. No detail is requested for point sources. */
export function planetDetailLevel(radiusPixels: number, visible: boolean): 0 | 1 | 2 | 3 {
  if (!visible || !Number.isFinite(radiusPixels) || radiusPixels < 6) return 0;
  if (radiusPixels < 48) return 1;
  return radiusPixels < 160 ? 2 : 3;
}
