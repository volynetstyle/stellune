import { BAND_CENTRE_NM } from './spectralData.ts';

// B 68. SIMBAD LDN 57 centre. Projected isothermal sphere fit, ξmax=6.9, R=100″
// (Alves et al. 2001, arXiv:1910.09121). Approximate peak AV=30 mag.
// Samples at i R/15 of ∫ρ(√(r²+z²)) dz normalized to the axial column.
export const screen = {
  ra: ((17 + 22 / 60 + 38.2 / 3600) * Math.PI) / 12,
  dec: (-(23 + 49 / 60 + 34 / 3600) * Math.PI) / 180,
  radius: (100 * Math.PI) / 648000,
  av: [30, 29.232, 27.12, 24.139, 20.817, 17.557, 14.594, 12.017, 9.827, 7.983, 6.427, 5.101, 3.944, 2.893, 1.849, 0],
};

// Cardelli, Clayton & Mathis (1989), optical interval. RV=3.1 is a diffuse ISM assumption.
export const depthPerMagnitude = BAND_CENTRE_NM.map((nm) => {
  const y = 1000 / nm - 1.82;
  const poly = (...coeff: number[]) => coeff.reduce((v, c) => v * y + c);
  const a = poly(0.32999, -0.7753, 0.01979, 0.72085, -0.02427, -0.50447, 0.17699, 1);
  const b = poly(-2.09002, 5.3026, -0.62251, -5.38434, 1.07233, 2.28305, 1.41338, 0);
  return 0.4 * Math.LN10 * (a + b / 3.1);
});
