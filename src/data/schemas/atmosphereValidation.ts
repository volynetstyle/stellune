export function normalizeUtc(value: string): string {
  if (
    typeof value !== 'string' ||
    !/(Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new RangeError('Observation time must include an explicit UTC offset.');
  return new Date(value).toISOString();
}

export function normalizeLongitude(value: number): number {
  if (!Number.isFinite(value) || value < -180 || value > 360)
    throw new RangeError('Longitude must be in [-180, 360].');
  return ((((value + 180) % 360) + 360) % 360) - 180;
}
