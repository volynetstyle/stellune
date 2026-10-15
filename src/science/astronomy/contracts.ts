import type { TimeInstant, Vec3 } from '../../core/units/index.ts';
import type { ResourceRevision } from '../../data/schemas/provenance.ts';

/** Barycentric J2000/ICRF kernel state. Positions are km; velocities are km/s. */
export interface EphemerisState {
  readonly positionKm: Vec3;
  readonly velocityKmPerSecond: Vec3;
}

/** Scientific contract; binary kernels, retrieval and cache policy belong to adapters/runtime. */
export interface EphemerisProvider {
  readonly resourceRevisions?: readonly ResourceRevision[];
  readonly pck: ReadonlyMap<string, readonly number[]>;
  readonly leaps: { utcToTdb(date: Date): TimeInstant<'TDB'> };
  state(target: number, epoch: TimeInstant<'TDB'>, observer?: number): EphemerisState;
}
