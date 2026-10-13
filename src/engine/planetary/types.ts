import type { Vec3, TimeInstant } from '../observation/units.ts';
import type { SpectralDistribution } from '../observation/spectrum.ts';
import type { Matrix3 } from '../../shared/vector.ts';

export type Reflectance = SpectralDistribution<'1'>;
export type SpectralRadiance = SpectralDistribution<'W m^-2 sr^-1 nm^-1'>;
export interface DataProvenance {
  readonly source: string;
  readonly url: string;
  readonly license: string;
  readonly attribution: string;
  readonly quality: 'calibrated' | 'derived' | 'approximation' | 'visual-reference';
  readonly assumptions: readonly string[];
}
export type FieldSemantic =
  | 'height'
  | 'reflectance'
  | 'radiance-factor'
  | 'radiance'
  | 'brdf-parameter'
  | 'roughness'
  | 'optical-depth'
  | 'single-scattering-albedo'
  | 'asymmetry'
  | 'emissivity'
  | 'mask';
export interface GeographicCoordinates {
  longitude: number;
  latitude: number;
}
export interface RasterField {
  readonly semantic: FieldSemantic;
  readonly unit: 'm' | '1' | 'rad' | 'W m^-2 sr^-1 nm^-1';
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly values: readonly number[];
  readonly wavelengthsNm?: readonly number[];
  readonly mapping: {
    readonly projection: 'equirectangular';
    readonly latitudeType: 'planetocentric' | 'planetographic';
    readonly longitudeDirection: 'east' | 'west';
    readonly centralLongitudeDegrees: number;
    readonly northFirst: boolean;
  };
  readonly datum?: { readonly name: string; readonly radiusMeters: number };
  readonly provenance: DataProvenance;
}
export interface Ellipsoid {
  readonly radiiMeters: readonly [number, number, number];
}
export type BRDFModel =
  | { readonly kind: 'lambert' }
  | {
      readonly kind: 'hapke';
      readonly singleScatteringAlbedo: number;
      readonly asymmetry: number;
      readonly oppositionAmplitude: number;
      readonly oppositionWidth: number;
      readonly roughnessRadians: number;
      readonly referenceReflectance?: number;
    }
  | {
      readonly kind: 'ross-li';
      readonly isotropic: Reflectance;
      readonly volumetric: Reflectance;
      readonly geometric: Reflectance;
      readonly parameters?: RasterField;
    }
  | {
      readonly kind: 'ocean';
      readonly refractiveIndex: number;
      readonly windSpeedMetersPerSecond: number;
      readonly diffuse: Reflectance;
    };
export interface SurfaceMaterial {
  readonly bands: Reflectance;
  readonly field?: RasterField;
  readonly model: BRDFModel;
  readonly ocean?: Extract<BRDFModel, { kind: 'ocean' }>;
  readonly oceanMask?: RasterField;
}
export interface AtmosphericLayer {
  readonly baseAltitudeMeters: number;
  readonly topAltitudeMeters: number;
  readonly scaleHeightMeters: number;
  readonly opticalDepth: Reflectance;
  readonly singleScatteringAlbedo: Reflectance;
  readonly asymmetry: number;
  readonly phase: 'rayleigh' | 'henyey-greenstein';
  readonly state?: DynamicCloudField;
}
export interface AtmosphericMedium {
  readonly layers: readonly AtmosphericLayer[];
  /** Discrete ordinate source iterations; zero selects single scattering. */
  readonly scatteringOrders: number;
}
export interface DynamicCloudField {
  readonly epochs: readonly {
    readonly epoch: TimeInstant<'TDB'>;
    readonly opticalDepth: RasterField;
  }[];
  readonly interpolation: 'nearest' | 'linear';
  readonly angularVelocityRadiansPerSecond: number;
  readonly provenance: DataProvenance;
}
export interface RingMedium {
  readonly innerRadiusMeters: number;
  readonly outerRadiusMeters: number;
  readonly halfThicknessMeters: number;
  readonly profile: readonly {
    readonly radiusMeters: number;
    readonly normalOpticalDepth: number;
  }[];
  readonly singleScatteringAlbedo: Reflectance;
  readonly asymmetry: number;
  readonly provenance: DataProvenance;
}
interface PlanetBase {
  readonly id: string;
  readonly shape: { readonly referenceEllipsoid: Ellipsoid; readonly height?: RasterField };
  readonly atmosphere?: AtmosphericMedium;
  readonly clouds?: DynamicCloudField;
  readonly rings?: RingMedium;
  readonly provenance: readonly DataProvenance[];
}
export interface PlanetSurface extends PlanetBase {
  readonly kind: 'surface';
  readonly reflectance: SurfaceMaterial;
}
export interface VolumetricPlanet extends PlanetBase {
  readonly kind: 'volume';
  readonly atmosphere: AtmosphericMedium;
  readonly reflectance?: never;
}
export type PlanetAsset = PlanetSurface | VolumetricPlanet;
/** Body-fixed metres, unit direction, geometric ray (no refraction). */
export interface Ray {
  readonly origin: Vec3;
  readonly direction: Vec3;
  readonly minimum?: number;
  readonly maximum?: number;
}
export interface Intersection {
  readonly distance: number;
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly coordinates: GeographicCoordinates;
}
export interface Intersectable {
  intersect(ray: Ray): Intersection | null;
}
export interface BRDFContext {
  readonly intersection: Intersection;
  readonly incoming: Vec3;
  readonly outgoing: Vec3;
  readonly epoch: TimeInstant<'TDB'>;
}
export interface SurfaceContext extends BRDFContext {
  readonly spectralIrradiance: SpectralDistribution<'W m^-2 nm^-1'>;
}
export interface RadianceMaterial {
  evaluate(ctx: SurfaceContext): SpectralRadiance;
}
export interface MediumContext {
  readonly ray: Ray;
  readonly epoch: TimeInstant<'TDB'>;
  readonly illumination: SolarIllumination;
  readonly blockers?: readonly Intersectable[];
  /** Additional grey attenuation of direct sunlight (for example, rings). */
  readonly solarTransmittance?: (ray: Ray) => number;
}
export interface ParticipatingMedium {
  transmittance(ray: Ray, epoch: TimeInstant<'TDB'>): Reflectance;
  scattering(ctx: MediumContext): SpectralRadiance;
}
export interface SolarIllumination {
  readonly center: Vec3;
  readonly radiusMeters: number;
  readonly spectralIrradiance: SpectralDistribution<'W m^-2 nm^-1'>;
  readonly samples: number;
}
export interface PlanetState {
  readonly epoch: TimeInstant<'TDB'>;
  readonly positionMeters: Vec3;
  readonly velocityMetersPerSecond: Vec3;
  readonly inertialToBody: Matrix3;
  readonly provider: string;
  readonly assumptions: readonly string[];
}
