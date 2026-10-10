/** Power-of-two footprint shared by CPU and GPU optical kernels. */
export function kernelFootprint(fwhmPixels: number, maxFootprint = 128) {
  const limit = 2 ** Math.floor(Math.log2(Math.max(1, Math.min(128, maxFootprint))));
  const fwhm = Math.max(1, Math.min(limit / 8, fwhmPixels));
  const size = Math.min(limit, Math.max(Math.min(32, limit), 2 ** Math.ceil(Math.log2(fwhm * 8))));
  return { size, fwhm };
}
