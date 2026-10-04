/** CPU coordinates remain float64, with a named reference frame and length unit. */
export type ReferenceFrame =
  | "ICRF"
  | "EQJ"
  | "CIRS"
  | "ITRF"
  | "ENU"
  | "HOR-EUS";
export type LengthUnit = "m" | "km" | "AU";
export type TimeScale = "UTC" | "UT1" | "TT" | "TDB";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
export interface Position<
  F extends ReferenceFrame,
  U extends LengthUnit,
> extends Vec3 {
  readonly frame: F;
  readonly unit: U;
}
export interface Direction<F extends ReferenceFrame> extends Vec3 {
  readonly frame: F;
}
export interface TimeInstant<S extends TimeScale> {
  readonly julianDay: number;
  readonly scale: S;
}
export interface Velocity<
  F extends ReferenceFrame,
  U extends LengthUnit,
> extends Vec3 {
  readonly frame: F;
  readonly unit: `${U}/day`;
}

export const ASTRONOMICAL_UNIT_METERS = 149_597_870_700;
export const SPEED_OF_LIGHT_METERS_PER_SECOND = 299_792_458;
export const SECONDS_PER_DAY = 86_400;
export const ARCSECONDS_PER_RADIAN = (180 * 3600) / Math.PI;

export function position<F extends ReferenceFrame, U extends LengthUnit>(
  frame: F,
  unit: U,
  vector: Vec3,
): Position<F, U> {
  if (![vector.x, vector.y, vector.z].every(Number.isFinite)) {
    throw new RangeError("Position components must be finite.");
  }
  return { ...vector, frame, unit };
}

export function direction<F extends ReferenceFrame>(
  frame: F,
  vector: Vec3,
): Direction<F> {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError("Direction must be finite and nonzero.");
  return {
    x: vector.x / length,
    y: vector.y / length,
    z: vector.z / length,
    frame,
  };
}

export function timeInstant<S extends TimeScale>(
  julianDay: number,
  scale: S,
): TimeInstant<S> {
  if (!Number.isFinite(julianDay))
    throw new RangeError("Julian day must be finite.");
  return { julianDay, scale };
}

/** Date has POSIX UTC semantics: it cannot represent a leap second. No TT/UT1 conversion is implied. */
export function utcInstant(date: Date): TimeInstant<"UTC"> {
  return timeInstant(date.getTime() / 86_400_000 + 2_440_587.5, "UTC");
}

export function convertPositionUnit<
  F extends ReferenceFrame,
  U extends LengthUnit,
>(value: Position<F, LengthUnit>, unit: U): Position<F, U> {
  const metersPerUnit: Record<LengthUnit, number> = {
    m: 1,
    km: 1000,
    AU: ASTRONOMICAL_UNIT_METERS,
  };
  const factor = metersPerUnit[value.unit] / metersPerUnit[unit];
  return position(value.frame, unit, {
    x: value.x * factor,
    y: value.y * factor,
    z: value.z * factor,
  });
}
