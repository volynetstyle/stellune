// Singular isothermal ellipsoid in principal axes. Angles in arcseconds, x west, y north.
// Q2237+0305: SIMBAD centre, Wertz et al. (2014) tables 7–8. Strength and source
// coordinates in this convention fitted by back-projecting the CASTLES positions.
export const cross = {
  ra: 15 * (22 + 40 / 60 + 30.234 / 3600),
  dec: 3 + 21 / 60 + 30.63 / 3600,
  ratio: 0.6649,
  rotation: Math.PI / 2 - 1.972,
  strength: 0.73071905,
  west: 0.06444291,
  north: -0.01262152,
  magnitude: 19.5,
  galaxyMagnitude: 15,
  halfLight: 4.1,
};

export function solveLens({ ratio: q, rotation, strength, west, north }: typeof cross) {
  const c = Math.cos(rotation),
    s = Math.sin(rotation),
    e = Math.sqrt(1 - q * q);
  const u = west * c + north * s,
    v = north * c - west * s;
  // The deflection depends only on polar angle. Solve the transverse equation
  // first, then recover the radius and discard backwards solutions.
  function ray(a: number) {
    const x = Math.cos(a),
      y = Math.sin(a),
      h = Math.hypot(q * x, y);
    const ax = (strength / e) * Math.atan((e * x) / h),
      ay = (strength / e) * Math.atanh((e * y) / h);
    const r = x * (u + ax) + y * (v + ay);
    const transverse = x * (v + ay) - y * (u + ax);
    const arrival = (ax * ax + ay * ay) / 2 - r * (x * ax + y * ay);
    return {
      transverse,
      r,
      west: r * (c * x - s * y),
      north: r * (s * x + c * y),
      gain: 1 / Math.abs(1 - strength / (r * h)),
      arrival,
    };
  }
  const roots = [];
  const step = Math.PI / 64;
  for (let i = 0; i < 128; i++) {
    let lo = i * step,
      hi = (i + 1) * step;
    const positive = ray(lo).transverse >= 0;
    if (ray(hi).transverse >= 0 === positive) continue;
    for (let k = 0; k < 44; k++) {
      const mid = (lo + hi) / 2;
      if (ray(mid).transverse >= 0 === positive) lo = mid;
      else hi = mid;
    }
    const image = ray((lo + hi) / 2);
    if (image.r > 0) roots.push(image);
  }
  // Relative Fermat delays in seconds, assuming D_delta_t/c ~ 180 Mpc/c.
  const first = Math.min(...roots.map((p) => p.arrival));
  return roots.map(({ west, north, gain, arrival }) => ({
    west,
    north,
    gain,
    delay: (arrival - first) * 1.85e16 * (Math.PI / 648000) ** 2,
  }));
}
