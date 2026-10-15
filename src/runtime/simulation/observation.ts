import { createObservationContext } from '../../observation/context/create.ts';
import type { ObservationSnapshot } from '../../observation/context/types.ts';
import type { ObservationEnvironment } from '../../observation/environment/state.ts';
import type { ObserverLocation } from '../../science/astronomy/observers.ts';
import type { EphemerisProvider } from '../../science/astronomy/contracts.ts';
import type { PlanetAsset } from '../../science/planetary/types.ts';
import { OBSERVATION_DATASET_REVISIONS } from '../../data/provenance/registry.ts';
import {
  OBSERVATION_GEOMETRY_MODEL,
  ATMOSPHERE_TRANSMISSION_MODEL,
} from '../../science/models/contracts.ts';
import { createObservationSampler, MAXIMUM_EPHEMERIS_AGE_MS } from './sampler.ts';
import { copyData } from '../../core/records/copy.ts';

/** Headless owner of physical revisions. Presentation changes cannot invalidate this runtime. */
export function createObservationRuntime() {
  const sampler = createObservationSampler();
  let snapshot: ObservationSnapshot | undefined;
  let revision = 0,
    resourceRevision = 0,
    environmentRevision = 0;
  let disposed = false;
  const assertActive = () => {
    if (disposed) throw new Error('Observation runtime has been disposed.');
  };

  return {
    evaluate(
      date: Date,
      observer: ObserverLocation,
      refraction: boolean,
      environment: ObservationEnvironment,
    ): ObservationSnapshot {
      assertActive();
      const previous = snapshot?.context;
      if (
        snapshot &&
        snapshot.revisions.resources === resourceRevision &&
        previous!.utcUnixMs === date.getTime() &&
        previous!.observer.name === observer.name &&
        previous!.observer.latitude === observer.latitude &&
        previous!.observer.longitude === observer.longitude &&
        previous!.observer.elevation === observer.elevation &&
        previous!.refraction === refraction &&
        previous!.environment === environment
      )
        return snapshot;

      const context = createObservationContext(date, observer, refraction, environment);
      const frame = sampler(
        new Date(context.utcUnixMs),
        context.observer,
        refraction,
        environment.atmosphere,
      );
      const sample = sampler.inspect();
      if (previous?.environment !== environment) environmentRevision++;
      revision++;
      // The context is authoritative; Date remains in the legacy numerical DTO for compatibility.
      snapshot = Object.freeze({
        context,
        frame: Object.freeze(frame),
        revision,
        revisions: Object.freeze({
          ephemerides: sample.ephemerisRevision,
          geometry: revision,
          environment: environmentRevision,
          resources: resourceRevision,
        }),
        accuracy: Object.freeze({
          ephemerisSampleUtcMs: sample.ephemerisSampleUtcMs,
          ephemerisAgeMs: Math.abs(context.utcUnixMs - sample.ephemerisSampleUtcMs),
          maximumEphemerisAgeMs: MAXIMUM_EPHEMERIS_AGE_MS,
        }),
        provenance: Object.freeze({
          models: Object.freeze([OBSERVATION_GEOMETRY_MODEL.id, ATMOSPHERE_TRANSMISSION_MODEL.id]),
          datasets: OBSERVATION_DATASET_REVISIONS,
          externalResources: Object.freeze(
            sample.resourceRevisions.map((resource) => Object.freeze({ ...resource })),
          ),
          providers: Object.freeze([
            ...new Set(frame.radiators.flatMap((r) => (r.planet ? [r.planet.provider] : []))),
          ]),
          assets: Object.freeze(
            frame.radiators.flatMap((r) =>
              r.planet
                ? [
                    Object.freeze({
                      id: r.planet.asset.id,
                      sources: Object.freeze(r.planet.asset.provenance.map((p) => p.source)),
                      assumptions: Object.freeze([
                        ...r.planet.assumptions,
                        ...r.planet.asset.provenance.flatMap((p) => p.assumptions),
                      ]),
                      provenance: r.planet.asset.provenance,
                    }),
                  ]
                : [],
            ),
          ),
        }),
      });
      return snapshot;
    },
    setSpice(provider: EphemerisProvider) {
      assertActive();
      sampler.setSpice(provider);
      resourceRevision++;
    },
    setAsset(asset: PlanetAsset) {
      assertActive();
      // The caller can continue editing its input without changing an accepted observation.
      sampler.setAsset(copyData(asset));
      resourceRevision++;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      snapshot = undefined;
      sampler.dispose();
    },
  };
}
