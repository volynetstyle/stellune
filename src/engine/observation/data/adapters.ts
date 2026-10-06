import type { AtmosphericObservation, OfflineAtmosphereFile } from './types.ts';

export const OZONE_MOLECULES_PER_KG = 6.02214076e23 / 0.0479982;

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

function pressure(value: number, unit: string): number {
  if (unit === 'Pa') return value;
  if (unit === 'hPa' || unit === 'mbar') return value * 100;
  throw new RangeError(`Unsupported pressure unit: ${unit}`);
}
function temperature(value: number, unit: string): number {
  if (unit === 'K') return value;
  if (unit === 'degC') return value + 273.15;
  throw new RangeError(`Unsupported temperature unit: ${unit}`);
}
function ozone(value: number, unit: string): number {
  if (unit === 'kg m^-2') return value * OZONE_MOLECULES_PER_KG;
  if (unit === 'DU') return value * 2.687e20;
  if (unit === 'molecules m^-2') return value;
  throw new RangeError(`Unsupported ozone unit: ${unit}`);
}

/** Import validates a complete file before exposing any observations; no fabricated missing fields. */
export function importAtmosphereFile(text: string): readonly AtmosphericObservation[] {
  const file = JSON.parse(text) as OfflineAtmosphereFile;
  if (
    file.schema !== 'stellune.atmosphere-offline/v1' ||
    !['cams', 'era5', 'measurement'].includes(file.provider) ||
    typeof file.dataset !== 'string' ||
    !file.dataset.trim() ||
    typeof file.product !== 'string' ||
    !file.product.trim() ||
    typeof file.synthetic !== 'boolean' ||
    !file.variables ||
    !Array.isArray(file.records) ||
    file.records.length === 0
  )
    throw new RangeError('Invalid offline atmosphere schema or provenance.');
  Object.values(file.variables).forEach((variable) => {
    if (
      !variable ||
      typeof variable.unit !== 'string' ||
      typeof variable.convention !== 'string' ||
      !variable.convention.trim()
    )
      throw new RangeError('Every input variable needs units and a convention.');
  });
  const names =
    file.provider === 'measurement'
      ? {
          pressure: 'pressure',
          temperature: 'temperature',
          ozone: 'ozone',
          water: 'water',
          humidity: 'humidity',
        }
      : {
          pressure: 'sp',
          temperature: 't2m',
          ozone: file.provider === 'cams' ? 'gtco3' : 'tco3',
          water: 'tcwv',
          humidity: 'rh',
        };
  const ids = new Set<string>();
  return Object.freeze(
    file.records.map((record: OfflineAtmosphereFile['records'][number]): AtmosphericObservation => {
      if (
        typeof record.id !== 'string' ||
        !record.id ||
        ids.has(record.id) ||
        ![record.latitudeDegrees, record.longitudeDegrees, record.surfaceAltitudeMeters].every(
          Number.isFinite,
        ) ||
        Math.abs(record.latitudeDegrees) > 90 ||
        !record.values ||
        !Object.values(record.values).every(Number.isFinite)
      )
        throw new RangeError('Invalid observation record or duplicate id.');
      ids.add(record.id);
      const variables = Object.fromEntries(
        Object.entries(file.variables).map(([key, value]) => [key, Object.freeze({ ...value })]),
      );
      const read = (name: string, convert: (value: number, unit: string) => number) => {
        const value = record.values[name];
        if (value === undefined) return undefined;
        const descriptor = variables[name];
        if (!descriptor) throw new RangeError(`No units for variable ${name}.`);
        return convert(value, descriptor.unit);
      };
      // Reject supplied variables whose units are unspecified, even if currently unsupported.
      Object.keys(record.values).forEach((key) => {
        if (!variables[key]) throw new RangeError(`No metadata for variable ${key}.`);
      });
      const surfacePressurePa = read(names.pressure, pressure);
      const surfaceTemperatureK = read(names.temperature, temperature);
      const ozoneColumnMoleculesM2 = read(names.ozone, ozone);
      const precipitableWaterKgM2 = read(names.water, (value, unit) => {
        if (unit !== 'kg m^-2' && unit !== 'mm')
          throw new RangeError('Water column needs kg m^-2 or mm liquid water.');
        return value;
      });
      const relativeHumidityFraction = read(names.humidity, (value, unit) => {
        if (unit === '%') return value / 100;
        if (unit === '1') return value;
        throw new RangeError('Humidity needs percent or fraction units.');
      });
      const aerosolOpticalDepth = Object.entries(record.values)
        .filter(([name]) => /^aod\d+$/.test(name))
        .map(([name, value]) => {
          if (variables[name]!.unit !== '1' || value < 0)
            throw new RangeError('AOD must be nonnegative and dimensionless.');
          const wavelengthNm = Number(name.slice(3));
          if (wavelengthNm <= 0) throw new RangeError('AOD wavelength must be positive.');
          return Object.freeze({ wavelengthNm, value });
        })
        .sort((a, b) => a.wavelengthNm - b.wavelengthNm);
      if (
        [surfacePressurePa, ozoneColumnMoleculesM2, precipitableWaterKgM2].some(
          (v) => v !== undefined && v < 0,
        ) ||
        (surfaceTemperatureK !== undefined && surfaceTemperatureK <= 0) ||
        (relativeHumidityFraction !== undefined &&
          (relativeHumidityFraction < 0 || relativeHumidityFraction > 1))
      )
        throw new RangeError('Observed quantities lie outside their physical domain.');
      const gridCell = record.gridCell === undefined ? null : Object.freeze({ ...record.gridCell });
      if (
        gridCell &&
        !Object.values(gridCell).every(
          (value) =>
            typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)),
        )
      )
        throw new RangeError('Invalid grid cell provenance.');
      return Object.freeze({
        id: record.id,
        provenance: Object.freeze({
          source: file.provider,
          dataset: file.dataset,
          product: file.product,
          synthetic: file.synthetic,
          validTimeUtc: normalizeUtc(record.validTimeUtc),
          referenceTimeUtc:
            record.referenceTimeUtc === null ? null : normalizeUtc(record.referenceTimeUtc),
          location: Object.freeze({
            latitudeDegrees: record.latitudeDegrees,
            longitudeDegrees: normalizeLongitude(record.longitudeDegrees),
            surfaceAltitudeMeters: record.surfaceAltitudeMeters,
          }),
          gridCell,
          originalVariables: Object.freeze(variables),
        }),
        ...(surfacePressurePa === undefined ? {} : { surfacePressurePa }),
        ...(surfaceTemperatureK === undefined ? {} : { surfaceTemperatureK }),
        ...(ozoneColumnMoleculesM2 === undefined ? {} : { ozoneColumnMoleculesM2 }),
        ...(precipitableWaterKgM2 === undefined ? {} : { precipitableWaterKgM2 }),
        ...(relativeHumidityFraction === undefined ? {} : { relativeHumidityFraction }),
        ...(aerosolOpticalDepth.length === 0
          ? {}
          : { aerosolOpticalDepth: Object.freeze(aerosolOpticalDepth) }),
      });
    }),
  );
}
