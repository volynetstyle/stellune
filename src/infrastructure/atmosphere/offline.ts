import { importAtmosphereFile } from '../../adapters/atmosphere/offline.ts';
import { normalizeLongitude, normalizeUtc } from '../../data/schemas/atmosphereValidation.ts';
import type {
  AtmosphereDataProvider,
  AtmosphereDataQuery,
  AtmosphericObservation,
} from '../../data/schemas/atmosphere.ts';

/** Offline provider accepts exported file contents and never accesses the network or the filesystem. */
export class OfflineAtmosphereProvider implements AtmosphereDataProvider {
  readonly id: string;
  readonly observations: readonly AtmosphericObservation[];
  constructor(files: readonly string[], id = 'offline') {
    this.id = id;
    const observations = files.flatMap((text) => [...importAtmosphereFile(text)]);
    if (new Set(observations.map((observation) => observation.id)).size !== observations.length)
      throw new RangeError('Observation ids must be unique across files.');
    this.observations = Object.freeze(observations);
  }
  async load(query: AtmosphereDataQuery): Promise<readonly AtmosphericObservation[]> {
    normalizeUtc(query.validTimeUtc);
    normalizeLongitude(query.longitudeDegrees);
    if (!Number.isFinite(query.latitudeDegrees) || Math.abs(query.latitudeDegrees) > 90)
      throw new RangeError('Query latitude must be in [-90, 90].');
    // Return available support points; interpolation/coverage policies are independent.
    return this.observations;
  }
}
