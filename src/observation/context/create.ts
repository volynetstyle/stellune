import { utcInstant } from '../../core/units/index.ts';
import { validateLocation } from '../../science/astronomy/ephemeris.ts';
import type { ObserverLocation } from '../../science/astronomy/observers.ts';
import type { ObservationEnvironment } from '../environment/state.ts';
import type { ObservationContext } from './types.ts';

export function createObservationContext(
  date: Date,
  observer: ObserverLocation,
  refraction: boolean,
  environment: ObservationEnvironment,
): ObservationContext {
  return Object.freeze({
    instant: Object.freeze(utcInstant(date)),
    utcUnixMs: date.getTime(),
    observer: Object.freeze({ ...validateLocation(observer) }),
    referenceFrame: 'HOR-EUS' as const,
    refraction,
    environment,
  });
}
