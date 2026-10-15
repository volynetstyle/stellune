import { calculateBodyEphemerides } from '../../science/astronomy/ephemeris.ts';
import type { BodyEphemeris, ObserverLocation } from '../../science/astronomy/ephemeris.ts';
import type { EphemerisProvider } from '../../science/astronomy/contracts.ts';
import type { PlanetAsset } from '../../science/planetary/types.ts';
import { validatePlanet } from '../../science/planetary/validation.ts';
import type { AtmosphereOpticalState } from '../../science/atmosphere/models/state.ts';
import { observe, type ObservationFrame } from '../../observation/pipeline/model.ts';
export const MAXIMUM_EPHEMERIS_AGE_MS = 1000;

/**
 * Local orientation updates every frame; Equator/Illumination are sampled at most
 * one simulated second apart. Large/reverse time steps and observer changes refresh
 * immediately. At high playback rates this naturally samples every rendered frame.
 * observe() remains the uncached reference for event searches and exact snapshots.
 */
export function createObservationSampler() {
  let epoch = NaN;
  let observer: ObserverLocation | undefined;
  let ephemerides: BodyEphemeris[] = [];
  let revision = 0;
  let spice: EphemerisProvider | undefined;
  let activeProvider: EphemerisProvider | undefined;
  let disposed = false;
  const assets = new Map<string, PlanetAsset>();
  const sample = (
    date: Date,
    location: ObserverLocation,
    atmosphere: boolean,
    opticalState?: AtmosphereOpticalState,
  ): ObservationFrame => {
    if (disposed) throw new Error('Observation sampler has been disposed.');
    const instant = date.getTime();
    if (
      !observer ||
      !Number.isFinite(epoch) ||
      Math.abs(instant - epoch) >= MAXIMUM_EPHEMERIS_AGE_MS ||
      observer.latitude !== location.latitude ||
      observer.longitude !== location.longitude ||
      observer.elevation !== location.elevation
    ) {
      let provider = spice;
      if (provider) {
        try {
          provider.state(399, provider.leaps.utcToTdb(date));
        } catch {
          provider = undefined;
        }
      }
      ephemerides = calculateBodyEphemerides(date, location, provider);
      activeProvider = provider;
      epoch = instant;
      revision++;
      observer = { ...location };
    }
    return observe(date, location, atmosphere, ephemerides, opticalState, assets);
  };
  return Object.assign(sample, {
    inspect() {
      return {
        ephemerisSampleUtcMs: epoch,
        ephemerisRevision: revision,
        resourceRevisions: activeProvider?.resourceRevisions?.length
          ? activeProvider.resourceRevisions
          : activeProvider
            ? [{ id: 'external-ephemeris', source: 'Caller-supplied provider', sha256: null }]
            : [],
      };
    },
    setSpice(provider: EphemerisProvider) {
      spice = provider;
      epoch = NaN;
    },
    setAsset(asset: PlanetAsset) {
      validatePlanet(asset);
      assets.set(asset.id, asset);
      epoch = NaN;
    },
    dispose() {
      disposed = true;
      spice = undefined;
      activeProvider = undefined;
      observer = undefined;
      ephemerides = [];
      assets.clear();
    },
  });
}
