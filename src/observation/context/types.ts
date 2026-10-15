import type { TimeInstant } from '../../core/units/index.ts';
import type { ObserverLocation } from '../../science/astronomy/observers.ts';
import type { ObservationEnvironment } from '../environment/state.ts';
import type { ObservationFrame } from '../pipeline/model.ts';
import type { ResourceRevision } from '../../data/schemas/provenance.ts';
import type { DataProvenance } from '../../science/planetary/types.ts';

/** Physical inputs only. Camera, exposure, viewport and GPU handles have no place here. */
export interface ObservationContext {
  readonly instant: TimeInstant<'UTC'>;
  readonly utcUnixMs: number;
  readonly observer: Readonly<ObserverLocation>;
  readonly referenceFrame: 'HOR-EUS';
  readonly refraction: boolean;
  readonly environment: ObservationEnvironment;
}

/** A coherent materialization of one physical context, with explicit cache age and provenance. */
export interface ObservationSnapshot {
  readonly context: ObservationContext;
  readonly frame: Readonly<ObservationFrame>;
  readonly revision: number;
  readonly revisions: {
    readonly ephemerides: number;
    readonly geometry: number;
    readonly environment: number;
    readonly resources: number;
  };
  readonly accuracy: {
    readonly ephemerisSampleUtcMs: number;
    readonly ephemerisAgeMs: number;
    /** Temporal sampling policy, not an angular or physical error bound. */
    readonly maximumEphemerisAgeMs: number;
  };
  readonly provenance: {
    readonly models: readonly string[];
    readonly datasets: readonly string[];
    readonly providers: readonly string[];
    readonly externalResources: readonly ResourceRevision[];
    readonly assets: readonly {
      readonly id: string;
      readonly sources: readonly string[];
      readonly assumptions: readonly string[];
      readonly provenance: readonly DataProvenance[];
    }[];
  };
}
