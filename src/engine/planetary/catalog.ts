import { spectralDistribution, SPECTRAL_WAVELENGTHS_NM } from '../observation/spectrum.ts';
import type {
  AtmosphericLayer,
  AtmosphericMedium,
  DataProvenance,
  PlanetAsset,
  Reflectance,
  RingMedium,
} from './types.ts';

export const fraction = (value: number | readonly number[]): Reflectance =>
  spectralDistribution('1', typeof value === 'number' ? Array<number>(12).fill(value) : value);
const provenance = (source: string, url: string, assumptions: string[]): DataProvenance => ({
  source,
  url,
  license: 'See source product license',
  attribution: source,
  quality: 'approximation',
  assumptions,
});
function layer(
  base: number,
  top: number,
  scale: number,
  tau: number | readonly number[],
  albedo: number,
  g: number,
  phase: AtmosphericLayer['phase'] = 'henyey-greenstein',
): AtmosphericLayer {
  return {
    baseAltitudeMeters: base,
    topAltitudeMeters: top,
    scaleHeightMeters: scale,
    opticalDepth: fraction(tau),
    singleScatteringAlbedo: fraction(albedo),
    asymmetry: g,
    phase,
  };
}
const molecularDepth = (tau: number) => SPECTRAL_WAVELENGTHS_NM.map((w) => tau * (550 / w) ** 4);
const methane = SPECTRAL_WAVELENGTHS_NM.map((w) => (w < 580 ? 0.04 : w < 700 ? 0.4 : 1.5));
const atmosphere = (
  layers: readonly AtmosphericLayer[],
  scatteringOrders = 3,
): AtmosphericMedium => ({ layers, scatteringOrders });
const scientific = provenance(
  'Stellune reference physical parameters',
  'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/',
  [
    'Spatially uniform reference fields until a calibrated product is imported.',
    'Atmospheric multiple scattering uses a local plane-parallel discrete ordinate closure.',
    'Hapke roughness uses a slope-shadowing approximation; parameters are not a calibrated body fit.',
  ],
);
const regolith = (singleScatteringAlbedo: number) => ({
  kind: 'hapke' as const,
  singleScatteringAlbedo,
  asymmetry: -0.25,
  oppositionAmplitude: 1,
  oppositionWidth: 0.05,
  roughnessRadians: 0.15,
});
const surface = (
  id: string,
  radii: readonly [number, number, number],
  albedo: number | readonly number[],
): PlanetAsset => ({
  id,
  kind: 'surface',
  shape: { referenceEllipsoid: { radiiMeters: radii } },
  reflectance: { bands: fraction(albedo), model: { kind: 'lambert' } },
  provenance: [scientific],
});
const giant = (
  id: string,
  equatorialKm: number,
  polarKm: number,
  layers: readonly AtmosphericLayer[],
): PlanetAsset => ({
  id,
  kind: 'volume',
  shape: {
    referenceEllipsoid: { radiiMeters: [equatorialKm * 1000, equatorialKm * 1000, polarKm * 1000] },
  },
  atmosphere: atmosphere(layers, 6),
  provenance: [scientific],
});
const moon = surface(
  'Moon',
  [1737400, 1737400, 1737400],
  SPECTRAL_WAVELENGTHS_NM.map((w) => 0.12 * (w / 550) ** 0.6),
);
const mercury = surface('Mercury', [2439700, 2439700, 2439700], 0.14);
const earth = surface('Earth', [6378137, 6378137, 6356752.314245], 0.2);
const mars = surface(
  'Mars',
  [3396190, 3396190, 3376200],
  [0.07, 0.08, 0.1, 0.13, 0.17, 0.2, 0.23, 0.25, 0.27, 0.28, 0.29, 0.3],
);
const venus = surface('Venus', [6051800, 6051800, 6051800], 0.15);
export const SATURN_REFERENCE_RINGS: RingMedium = {
  innerRadiusMeters: 74658000,
  outerRadiusMeters: 136780000,
  halfThicknessMeters: 10,
  profile: [
    [74658000, 0.05],
    [90000000, 0.2],
    [92000000, 0.1],
    [92100000, 1.5],
    [117500000, 2.5],
    [117600000, 0.005],
    [122000000, 0.005],
    [122100000, 0.5],
    [133000000, 0.6],
    [133500000, 0.001],
    [133700000, 0.5],
    [136780000, 0.3],
  ].map(([radiusMeters, normalOpticalDepth]) => ({
    radiusMeters: radiusMeters!,
    normalOpticalDepth: normalOpticalDepth!,
  })),
  singleScatteringAlbedo: fraction(0.8),
  asymmetry: 0.3,
  provenance: provenance(
    'PDS Saturn ring tables',
    'https://pds-rings.seti.org/saturn/saturn_tables.html',
    ['Representative radial zones; this is not an imported Cassini occultation profile.'],
  ),
};
/** Surface and volume assets are discriminated: giants cannot acquire a SurfaceMaterial. */
export const PLANET_ASSETS: Readonly<Record<string, PlanetAsset>> = Object.freeze({
  Moon: {
    ...moon,
    kind: 'surface',
    reflectance: {
      ...(moon.kind === 'surface' ? moon.reflectance : { bands: fraction(0.12) }),
      model: regolith(0.45),
    },
  },
  Mercury: {
    ...mercury,
    kind: 'surface',
    reflectance: { bands: fraction(0.14), model: regolith(0.5) },
  },
  Mars: {
    ...mars,
    atmosphere: atmosphere([
      layer(0, 80000, 11000, molecularDepth(0.004), 1, 0, 'rayleigh'),
      layer(
        0,
        60000,
        10000,
        SPECTRAL_WAVELENGTHS_NM.map((w) => 0.2 * (550 / w) ** 0.5),
        0.9,
        0.65,
      ),
    ]),
  },
  Earth: {
    ...earth,
    kind: 'surface',
    reflectance: {
      bands: fraction(0.2),
      model: {
        kind: 'ross-li',
        isotropic: fraction(0.2),
        volumetric: fraction(0.05),
        geometric: fraction(0.02),
      },
      ocean: {
        kind: 'ocean',
        refractiveIndex: 1.333,
        windSpeedMetersPerSecond: 5,
        diffuse: fraction(0.004),
      },
    },
    atmosphere: atmosphere(
      [
        layer(0, 100000, 8000, molecularDepth(0.1), 1, 0, 'rayleigh'),
        layer(0, 30000, 1500, 0.08, 0.95, 0.65),
        layer(2000, 12000, 3000, 0, 0.999, 0.85),
      ],
      4,
    ),
  },
  Venus: {
    ...venus,
    atmosphere: atmosphere(
      [
        layer(0, 100000, 15000, molecularDepth(8), 1, 0, 'rayleigh'),
        layer(45000, 75000, 6000, 40, 0.999, 0.75),
      ],
      24,
    ),
  },
  Jupiter: giant('Jupiter', 71492, 66854, [
    layer(0, 200000, 25000, 12, 0.995, 0.7),
    layer(60000, 250000, 40000, 0.3, 0.95, 0.4),
  ]),
  Saturn: {
    ...giant('Saturn', 60268, 54364, [
      layer(0, 250000, 45000, 14, 0.998, 0.75),
      layer(60000, 300000, 60000, 0.4, 0.95, 0.5),
    ]),
    rings: SATURN_REFERENCE_RINGS,
  },
  Uranus: giant('Uranus', 25559, 24973, [
    layer(0, 120000, 20000, 9, 0.995, 0.65),
    layer(10000, 150000, 25000, methane, 0.02, 0),
  ]),
  Neptune: giant('Neptune', 24764, 24341, [
    layer(0, 120000, 19000, 10, 0.995, 0.65),
    layer(
      10000,
      150000,
      25000,
      methane.map((v) => v * 1.1),
      0.02,
      0,
    ),
  ]),
});

export interface DataProduct {
  readonly id: string;
  readonly body: string;
  readonly semantic: string;
  readonly url: string;
  readonly use: string;
}
export const PLANET_DATA_PRODUCTS: readonly DataProduct[] = [
  {
    id: 'lola',
    body: 'Moon',
    semantic: 'height',
    url: 'https://svs.gsfc.nasa.gov/4720/',
    use: 'LOLA height, signed metres relative to 1737.4 km.',
  },
  {
    id: 'lroc',
    body: 'Moon',
    semantic: 'reflectance',
    url: 'https://wms.lroc.asu.edu/lroc/view_rdr/WAC_HAPKE_NORMALIZED',
    use: 'Use calibrated LROC bands. CGI Moon Kit requires an explicit visual-reference approximation.',
  },
  {
    id: 'messenger-dem',
    body: 'Mercury',
    semantic: 'height',
    url: 'https://astrogeology.usgs.gov/search/map/mercury_messenger_global_dem_665m',
    use: 'DEM in metres; planetocentric, east-positive.',
  },
  {
    id: 'mdis',
    body: 'Mercury',
    semantic: 'reflectance',
    url: 'https://astrogeology.usgs.gov/search/map/mercury_messenger_mdis_global_color_mosaic_665m',
    use: 'Calibrated 430/750/1000 nm bands. Enhanced colour is never visible albedo.',
  },
  {
    id: 'mola',
    body: 'Mars',
    semantic: 'height',
    url: 'https://pds-geosciences.wustl.edu/missions/mgs/megdr.html',
    use: 'MOLA topography/radius with declared datum.',
  },
  {
    id: 'tes',
    body: 'Mars',
    semantic: 'reflectance',
    url: 'https://astrogeology.usgs.gov/search/map/mars_mgs_tes_global_bolometric_albedo_map_7410m',
    use: 'TES bolometric albedo controls the energy normalization.',
  },
  {
    id: 'viking',
    body: 'Mars',
    semantic: 'chroma-reference',
    url: 'https://astrogeology.usgs.gov/search/map/mars_viking_colorized_global_mosaic_232m',
    use: 'Chroma ratios only, normalized against TES and solar band weights.',
  },
  {
    id: 'etopo',
    body: 'Earth',
    semantic: 'height',
    url: 'https://www.ncei.noaa.gov/products/etopo-global-relief-model',
    use: 'ETOPO topography and bathymetry; preserve vertical datum.',
  },
  {
    id: 'mcd43',
    body: 'Earth',
    semantic: 'brdf-parameter',
    url: 'https://www.umb.edu/spectralmass/terra_aqua_modis/v061/',
    use: 'MCD43 f_iso/f_vol/f_geo per spectral band; reflectance divided by pi to form BRDF.',
  },
  {
    id: 'modis-cloud',
    body: 'Earth',
    semantic: 'optical-depth',
    url: 'https://modis.gsfc.nasa.gov/data/dataprod/mod06.php',
    use: 'Time-dependent optical depth; cloud fraction requires a separate conversion.',
  },
  {
    id: 'magellan',
    body: 'Venus',
    semantic: 'height/emissivity',
    url: 'https://pds-geosciences.wustl.edu/missions/magellan/index.htm',
    use: 'Sub-cloud terrain only. Radar reflectivity is not visible reflectance.',
  },
  {
    id: 'akatsuki',
    body: 'Venus',
    semantic: 'radiance-constraint',
    url: 'https://pds-atmospheres.nmsu.edu/Venus/akatsuki.html',
    use: 'Calibrated UV radiance constrains clouds; no unmeasured visible extrapolation.',
  },
  ...['Jupiter', 'Saturn', 'Uranus', 'Neptune'].map((body) => ({
    id: `opal-${body.toLowerCase()}`,
    body,
    semantic: 'radiance-constraint',
    url: 'https://archive.stsci.edu/hlsp/opal',
    use: 'Epoch/filter FITS radiance constrains optical depth, SSA and phase; it is not baseColor.',
  })),
  {
    id: 'cassini',
    body: 'Saturn',
    semantic: 'optical-depth',
    url: 'https://pds-rings.seti.org/ringocc/',
    use: 'Normal radial optical-depth profiles; apply slant depth to every solar/view ray.',
  },
];
