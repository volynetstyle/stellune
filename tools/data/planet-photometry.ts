// Mallama, Krobusek & Pavlov (2017), Icarus 282, 19, arXiv:1609.05048, table 7: geometric albedos of the whole disc.
// U, B, V, R, I, Rc, Ic (Johnson–Cousins), then u′, g′, r′, i′, z′ (Sloan); effective wavelengths of their tables 1 and 2.
export const BANDPASSES = [360, 436, 549, 700, 900, 641, 798, 355, 469, 616, 748, 893] as const;
export const DISC_PHOTOMETRY = {
  mercury: [0.087, 0.105, 0.142, 0.172, 0.208, 0.158, 0.180, 0.095, 0.130, 0.169, 0.200, 0.237],
  venus: [0.348, 0.658, 0.689, 0.708, 0.584, 0.658, 0.640, 0.326, 0.664, 0.712, 0.708, 0.630],
  mars: [0.060, 0.088, 0.170, 0.288, 0.330, 0.250, 0.285, 0.061, 0.111, 0.245, 0.298, 0.325],
  jupiter: [0.358, 0.443, 0.538, 0.495, 0.321, 0.513, 0.389, 0.377, 0.509, 0.575, 0.456, 0.348],
  saturn: [0.203, 0.339, 0.499, 0.568, 0.423, 0.646, 0.543, 0.209, 0.436, 0.618, 0.601, 0.450],
  uranus: [0.502, 0.561, 0.488, 0.202, 0.079, 0.264, 0.089, 0.541, 0.559, 0.355, 0.120, 0.056],
  neptune: [0.578, 0.562, 0.442, 0.181, 0.067, 0.226, 0.072, 0.564, 0.533, 0.307, 0.101, 0.048],
} as const;

// The same paper, tables A-2.2 and A-4.2: the magnitude in U, B, V, R and I is C0 + C1 a + C2 a^2 + ..., a the phase angle
// in degrees. Here C1 and on; C0 is in the albedos above. For Venus the authors took U to be as B, and call I uncertain.
export const PHASE_FUNCTIONS = {
  venus: {
    limit: 165,
    bands: [
      [5.650e-3, 2.438e-4, -2.001e-6, 6.952e-9],
      [5.650e-3, 2.438e-4, -2.001e-6, 6.952e-9],
      [-1.044e-3, 3.687e-4, -2.814e-6, 8.938e-9],
      [5.853e-3, 1.475e-4, -4.645e-7, 1.220e-9],
      [-7.863e-3, 4.571e-4, -3.024e-6, 7.766e-9],
    ],
  },
  mars: {
    limit: 50,
    bands: [
      [0.01680, 0.0000228],
      [0.02445, -0.0001131],
      [0.02267, -0.0001302],
      [0.01906, -0.0000956],
      [0.02205, -0.0001931],
    ],
  },
} as const;
