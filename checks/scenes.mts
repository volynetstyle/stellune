// The fixed scenes of check:gpu (capture.mts), which check:invariants also records.
export const SCENES: Record<string, string> = {
  noon: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80',
  sunset: 't=2026-06-21T18:20:00Z&az=310&el=3&fov=70',
  twilight: 't=2026-06-21T19:05:00Z&az=320&el=8&fov=90',
  moonless: 't=2026-08-12T21:30:00Z&az=180&el=35&fov=100',
  fullmoon: 't=2026-08-28T21:00:00Z&az=150&el=15&fov=70',
  crescent: 't=2026-12-12T14:50:00Z&look=moon&fov=3&labels=0',
  evening: 't=2026-12-12T14:50:00Z&look=moon&fov=30&labels=0',
  moonzoom: 't=2026-08-28T22:00:00Z&look=moon&fov=0.8&labels=0',
  quarter: 't=2026-08-20T19:30:00Z&look=moon&fov=1.2&labels=0',
  jupiter: 't=2026-06-21T19:20:00Z&look=jupiter&fov=0.3&labels=0',
  zenith: 't=2026-08-12T21:30:00Z&az=0&el=89&fov=150&terrain=0',
  ground: 't=2026-06-21T07:00:00Z&az=200&el=-25&fov=60&labels=0',
  range: 't=2026-06-21T05:30:00Z&look=sun&fov=40&labels=0',
  // Both discs on the skyline: the crescent of 2 January 2027 with its dark side, without the trees that hide it, and the Sun.
  moonrise: 't=2027-01-02T01:06:00Z&look=moon&fov=70&terrain=0',
  sundown: 't=2026-06-21T18:06:00Z&look=sun&fov=70',
};

export const BENCH_SCENES: Record<string, string> = {
  // Daylight landscape: the photographed ground, lit by the Sun and sky.
  'day-landscape': 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70',
  // Moonless night, wide: the star cull and draw dominate.
  'night-wide': 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  // Time running at 1 h/s through sunset: the sky is recomputed every frame.
  'sunset-running': 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70&rate=3600',
  // A planet in an eyepiece: the only view that meters the frame, every frame (shaders/meter.wgsl).
  eyepiece: 't=2026-01-14T21:00:00Z&look=jupiter&fov=0.05',
};

/** The views whose cost is recorded (baseline.mts) and taken apart (ablate.mts): each has work that the others do not. */
export const COST_SCENES: Record<string, string> = {
  'day-landscape': BENCH_SCENES['day-landscape']!,
  'night-wide': BENCH_SCENES['night-wide']!,
  // The deepest level of stars that a wide field takes.
  'night-field': 't=2026-08-12T21:30:00Z&az=180&el=50&fov=12',
  // Moonlight: its veil over every pixel and the discs of 16 bands.
  moonlit: 't=2026-08-28T21:00:00Z&az=150&el=15&fov=70',
  // The Moon in an eyepiece: the meter runs twice.
  'moon-eyepiece': 't=2026-08-28T22:00:00Z&look=moon&fov=0.6',
  eyepiece: BENCH_SCENES.eyepiece!,
};
