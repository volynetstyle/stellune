/** Coordinate labels identify conventions, not implicit transformations between frames. */
export const COORDINATE_CONVENTIONS = Object.freeze({
  localRadiometry: Object.freeze({
    frame: 'HOR-EUS' as const,
    axes: ['East', 'Up', 'South'] as const,
    handedness: 'right' as const,
    azimuth: 'clockwise from North, degrees',
    altitude: 'above the local horizon, degrees',
  }),
  cameraGeometry: Object.freeze({
    frame: 'ENU' as const,
    axes: ['East', 'North', 'Up'] as const,
    handedness: 'right' as const,
    angles: 'radians',
    screen: 'CSS pixels; origin at top left',
  }),
  utc: 'POSIX UTC via Date; leap-second instants cannot be represented',
  kernel: 'J2000/ICRF; TDB Julian days; km and km/s at the provider boundary',
});
