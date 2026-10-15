import type { BodyPhysicalGeometry } from '../astronomy/ephemeris.ts';
import type { PlanetAsset } from './types.ts';
import type { Vec3, TimeInstant } from '../../core/units/index.ts';
import type { Matrix3 } from '../../core/math/vector.ts';
import { transform, transpose } from '../../core/math/vector.ts';
import { PLANET_ASSETS } from './catalog.ts';

export interface PlanetWorldState {
  readonly asset: PlanetAsset;
  readonly epoch: TimeInstant<'TDB'>;
  readonly observer: Vec3;
  readonly solarCenter: Vec3;
  readonly bodyToLocal: Matrix3;
  readonly provider: string;
  readonly assumptions: readonly string[];
}
export function planetWorldState(
  name: string,
  physical: BodyPhysicalGeometry,
  localMatrix: readonly number[],
  asset = PLANET_ASSETS[name],
): PlanetWorldState | undefined {
  if (!asset) return undefined;
  const bodyToInertial = transpose(physical.inertialToBody),
    columns = [
      { x: bodyToInertial[0], y: bodyToInertial[3], z: bodyToInertial[6] },
      { x: bodyToInertial[1], y: bodyToInertial[4], z: bodyToInertial[7] },
      { x: bodyToInertial[2], y: bodyToInertial[5], z: bodyToInertial[8] },
    ];
  const local: Matrix3 = [
      localMatrix[0]!,
      localMatrix[1]!,
      localMatrix[2]!,
      localMatrix[4]!,
      localMatrix[5]!,
      localMatrix[6]!,
      localMatrix[8]!,
      localMatrix[9]!,
      localMatrix[10]!,
    ],
    axes = columns.map((v) => transform(local, v));
  return {
    asset,
    epoch: physical.epoch,
    observer: physical.observerBodyMeters,
    solarCenter: physical.sunBodyMeters,
    bodyToLocal: [
      axes[0]!.x,
      axes[1]!.x,
      axes[2]!.x,
      axes[0]!.y,
      axes[1]!.y,
      axes[2]!.y,
      axes[0]!.z,
      axes[1]!.z,
      axes[2]!.z,
    ],
    provider: physical.provider,
    assumptions: physical.assumptions,
  };
}
