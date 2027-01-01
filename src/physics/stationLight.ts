// How bright the International Space Station may look: an estimate, which the card calls by that name, and no law.
//
// It rests on six passes measured on the pictures of ESO's all-sky camera ALPACA at Paranal in 2024 and 2026 (branch lab/iss-light,
// lab/iss-light/PARANAL.md). At 1000 km each pass fades with the phase angle alike, by 0.0153 mag a degree, and their levels
// at 90° lie around −0.67 with a deviation of 0.43 mag. Six passes do not tell how the next one will be: its panels may
// stand otherwise, and flash. So `SPREAD` is said along with every number, and it is a judgement, about two deviations.
const AT_90 = -0.67,
  PER_DEGREE = 0.0153;
/** Phase angles that were measured, degrees. Outside them the nearest one stands in. */
const MEASURED = [25, 130] as const;
/** By how much a pass may well be brighter or fainter than this, mag. */
export const SPREAD = 1;

/** By how many magnitudes it is fainter as the Sun sets for it, by the height of the Sun's centre over the limb of the solid Earth, in
 *  radii of the Sun. The air there takes light long before the edge does. */
const SUNSET: readonly [daylight: number, fainter: number][] = [
  [0, 3.5],
  [1, 2.6],
  [2, 1.3],
  [3, 0.35],
  [4, 0],
];

export interface StationLight {
  /** Sun–satellite–observer angle, radians. */
  readonly phaseAngle: number;
  readonly distanceKm: number;
  /** ObservedSatellite.daylight. */
  readonly daylight: number;
}

/** V outside the air, as an estimate; undefined in the shadow of the Earth. */
export function stationMagnitude({ phaseAngle, distanceKm, daylight }: StationLight): number | undefined {
  if (!(daylight > -1)) return undefined;
  const phase = Math.min(MEASURED[1], Math.max(MEASURED[0], (phaseAngle * 180) / Math.PI));
  return AT_90 + PER_DEGREE * (phase - 90) + 5 * Math.log10(distanceKm / 1000) + sunset(daylight);
}

function sunset(daylight: number) {
  const next = SUNSET.findIndex(([height]) => height > daylight);
  if (next < 0) return 0;
  // Not measured: from here it goes out until no part of the Sun is left.
  if (next === 0) return SUNSET[0]![1] - 2.5 * Math.log10(1 + daylight);
  const [low, before] = SUNSET[next - 1]!,
    [high, after] = SUNSET[next]!;
  return before + ((after - before) * (daylight - low)) / (high - low);
}
