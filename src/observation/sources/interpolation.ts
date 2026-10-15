import { normalizeLongitude, normalizeUtc } from '../../data/schemas/atmosphereValidation.ts';
import type { AtmosphericObservation, AtmosphereDataQuery } from '../../data/schemas/atmosphere.ts';

export interface AtmosphericInterpolation {
  readonly observation: AtmosphericObservation;
  readonly support: readonly {
    readonly observation: AtmosphericObservation;
    readonly weight: number;
  }[];
  readonly method: 'linear-time' | 'weighted-space';
}

const fields = [
  'surfacePressurePa',
  'surfaceTemperatureK',
  'relativeHumidityFraction',
  'precipitableWaterKgM2',
  'ozoneColumnMoleculesM2',
] as const;

function requireSameProduct(observations: readonly AtmosphericObservation[]) {
  const first = observations[0]!.provenance;
  if (
    observations.some(
      ({ provenance: p }) =>
        p.source !== first.source ||
        p.dataset !== first.dataset ||
        p.product !== first.product ||
        p.referenceTimeUtc !== first.referenceTimeUtc,
    )
  )
    throw new RangeError('Interpolation cannot mix products or forecast cycles.');
}

function blend(
  observations: readonly AtmosphericObservation[],
  weights: readonly number[],
  location: AtmosphericObservation['provenance']['location'],
  validTimeUtc: string,
  method: AtmosphericInterpolation['method'],
): AtmosphericInterpolation {
  if (
    observations.length === 0 ||
    weights.length !== observations.length ||
    !weights.every((weight) => Number.isFinite(weight) && weight >= 0) ||
    Math.abs(weights.reduce((a, b) => a + b, 0) - 1) > 1e-10
  )
    throw new RangeError('Interpolation weights must be nonnegative and sum to one.');
  requireSameProduct(observations);
  const first = observations[0]!;
  const values: Partial<Record<(typeof fields)[number], number>> = {};
  fields.forEach((field) => {
    if (observations.every((observation) => observation[field] !== undefined))
      values[field] = observations.reduce(
        (sum, observation, i) => sum + observation[field]! * weights[i]!,
        0,
      );
  });
  // Only wavelengths present in every support point are reconstructed.
  const aerosolOpticalDepth = first.aerosolOpticalDepth
    ?.filter((band) =>
      observations.every((o) =>
        o.aerosolOpticalDepth?.some((b) => b.wavelengthNm === band.wavelengthNm),
      ),
    )
    .map((band) =>
      Object.freeze({
        wavelengthNm: band.wavelengthNm,
        value: observations.reduce(
          (sum, observation, i) =>
            sum +
            observation.aerosolOpticalDepth!.find((b) => b.wavelengthNm === band.wavelengthNm)!
              .value *
              weights[i]!,
          0,
        ),
      }),
    );
  const originalVariables = Object.freeze(
    Object.fromEntries(
      observations.flatMap((o) =>
        Object.entries(o.provenance.originalVariables).map(([name, variable]) => [
          `${o.id}:${name}`,
          variable,
        ]),
      ),
    ),
  );
  const observation: AtmosphericObservation = Object.freeze({
    id: `${method}:${observations.map((o) => o.id).join('+')}:${validTimeUtc}`,
    provenance: Object.freeze({
      ...first.provenance,
      source: first.provenance.source,
      synthetic: observations.some((o) => o.provenance.synthetic),
      validTimeUtc,
      location: Object.freeze(location),
      gridCell: method === 'linear-time' ? first.provenance.gridCell : null,
      originalVariables,
    }),
    ...values,
    ...(aerosolOpticalDepth?.length
      ? { aerosolOpticalDepth: Object.freeze(aerosolOpticalDepth) }
      : {}),
  });
  return Object.freeze({
    observation,
    method,
    support: Object.freeze(
      observations.map((observation, i) => Object.freeze({ observation, weight: weights[i]! })),
    ),
  });
}

/** Bracketed interpolation only. No extrapolation, missing-data fill or forecast-cycle mixing. */
export function interpolateObservationTime(
  before: AtmosphericObservation,
  after: AtmosphericObservation,
  timeUtc: string,
): AtmosphericInterpolation {
  const instant = normalizeUtc(timeUtc),
    t = Date.parse(instant),
    a = Date.parse(before.provenance.validTimeUtc),
    b = Date.parse(after.provenance.validTimeUtc);
  if (
    b <= a ||
    t < a ||
    t > b ||
    JSON.stringify(before.provenance.location) !== JSON.stringify(after.provenance.location) ||
    JSON.stringify(before.provenance.gridCell) !== JSON.stringify(after.provenance.gridCell)
  )
    throw new RangeError(
      'Time interpolation needs matching spatial support and an ordered time bracket.',
    );
  const weight = (t - a) / (b - a);
  return blend(
    [before, after],
    [1 - weight, weight],
    before.provenance.location,
    instant,
    'linear-time',
  );
}

/** Spatial weights are supplied by a separate grid strategy; longitude wraps at the date line. */
export function interpolateObservationSpace(
  observations: readonly AtmosphericObservation[],
  weights: readonly number[],
  latitudeDegrees: number,
  longitudeDegrees: number,
): AtmosphericInterpolation {
  if (
    observations.length === 0 ||
    !Number.isFinite(latitudeDegrees) ||
    Math.abs(latitudeDegrees) > 90
  )
    throw new RangeError('Spatial interpolation requires support points and a valid location.');
  const first = observations[0]!.provenance;
  if (
    observations.some(
      (o) =>
        o.provenance.validTimeUtc !== first.validTimeUtc ||
        o.provenance.location.surfaceAltitudeMeters !== first.location.surfaceAltitudeMeters,
    )
  )
    throw new RangeError('Spatial support must share valid time and pressure reference altitude.');
  return blend(
    observations,
    weights,
    {
      latitudeDegrees,
      longitudeDegrees: normalizeLongitude(longitudeDegrees),
      surfaceAltitudeMeters: first.location.surfaceAltitudeMeters,
    },
    first.validTimeUtc,
    'weighted-space',
  );
}

/** Explicit nearest-sample policy, with required coverage limits supplied by the caller. */
export function selectNearestObservation(
  observations: readonly AtmosphericObservation[],
  query: AtmosphereDataQuery,
  limits: { maxTimeDifferenceSeconds: number; maxDistanceKm: number },
): AtmosphericObservation {
  const instant = Date.parse(normalizeUtc(query.validTimeUtc));
  const longitude = normalizeLongitude(query.longitudeDegrees);
  if (
    !Number.isFinite(query.latitudeDegrees) ||
    Math.abs(query.latitudeDegrees) > 90 ||
    !Object.values(limits).every((v) => Number.isFinite(v) && v >= 0)
  )
    throw new RangeError('Invalid selection location or coverage limits.');
  const radians = Math.PI / 180;
  const candidates = observations
    .map((observation) => {
      const location = observation.provenance.location;
      const dLat = (location.latitudeDegrees - query.latitudeDegrees) * radians,
        dLon = (location.longitudeDegrees - longitude) * radians;
      const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(query.latitudeDegrees * radians) *
          Math.cos(location.latitudeDegrees * radians) *
          Math.sin(dLon / 2) ** 2;
      const distanceKm = 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
      const timeSeconds =
        Math.abs(Date.parse(observation.provenance.validTimeUtc) - instant) / 1000;
      return { observation, distanceKm, timeSeconds };
    })
    .filter(
      (candidate) =>
        candidate.distanceKm <= limits.maxDistanceKm &&
        candidate.timeSeconds <= limits.maxTimeDifferenceSeconds,
    )
    .sort((a, b) => a.timeSeconds - b.timeSeconds || a.distanceKm - b.distanceKm);
  if (!candidates.length)
    throw new RangeError('No offline observation within the requested time/space coverage.');
  return candidates[0]!.observation;
}
