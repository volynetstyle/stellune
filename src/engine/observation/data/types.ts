export interface AtmosphericProvenance {
  readonly source: string;
  readonly dataset: string;
  readonly product: string;
  readonly synthetic: boolean;
  readonly validTimeUtc: string;
  readonly referenceTimeUtc: string | null;
  readonly location: {
    readonly latitudeDegrees: number;
    readonly longitudeDegrees: number;
    /** Reference surface for pressure, not necessarily mean sea level. */
    readonly surfaceAltitudeMeters: number;
  };
  readonly gridCell: Readonly<Record<string, string | number>> | null;
  readonly originalVariables: Readonly<
    Record<string, { readonly unit: string; readonly convention: string }>
  >;
}

/** Provider-independent observations, normalized at the adapter boundary. Missing means unknown. */
export interface AtmosphericObservation {
  readonly id: string;
  readonly provenance: AtmosphericProvenance;
  readonly surfacePressurePa?: number;
  readonly surfaceTemperatureK?: number;
  readonly relativeHumidityFraction?: number;
  readonly precipitableWaterKgM2?: number;
  readonly ozoneColumnMoleculesM2?: number;
  readonly aerosolOpticalDepth?: readonly {
    readonly wavelengthNm: number;
    readonly value: number;
  }[];
}

export interface AtmosphereDataQuery {
  readonly validTimeUtc: string;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
}

/** Providers retrieve observations only. Selection, interpolation and physics live elsewhere. */
export interface AtmosphereDataProvider {
  readonly id: string;
  load(query: AtmosphereDataQuery): Promise<readonly AtmosphericObservation[]>;
}

/** Explicit interchange for JSON exported from GRIB/NetCDF or measured tabular data. */
export interface OfflineAtmosphereFile {
  readonly schema: 'stellune.atmosphere-offline/v1';
  readonly provider: 'cams' | 'era5' | 'measurement';
  readonly dataset: string;
  readonly product: string;
  readonly synthetic: boolean;
  readonly variables: Readonly<
    Record<string, { readonly unit: string; readonly convention: string }>
  >;
  readonly records: readonly {
    readonly id: string;
    readonly validTimeUtc: string;
    readonly referenceTimeUtc: string | null;
    readonly latitudeDegrees: number;
    readonly longitudeDegrees: number;
    readonly surfaceAltitudeMeters: number;
    readonly gridCell?: Readonly<Record<string, string | number>>;
    readonly values: Readonly<Record<string, number>>;
  }[];
}
