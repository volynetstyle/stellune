export interface ScientificModelSpecification {
  readonly id: string;
  readonly inputs: string;
  readonly outputs: string;
  readonly assumptions: readonly string[];
  readonly implementations: Readonly<Record<string, string>>;
  /** Fixture acceptance limits are deliberately distinct from global error guarantees. */
  readonly validation: readonly {
    readonly test: string;
    readonly metric: string;
    readonly fixtureTolerance: number;
  }[];
}

export const ATMOSPHERE_TRANSMISSION_MODEL = Object.freeze({
  id: 'stellune.clear-spectral-transmission/v1',
  inputs: '12 wavelengths, 380–780 nm; radius and density in km; extinction in km^-1',
  outputs: 'Dimensionless spectral transmittance in [0, 1]',
  assumptions: [
    'Spherical Earth, radius 6371 km, clear atmosphere to 100 km.',
    'Dry molecular, exponential aerosol and ozone profiles; uniform cloud depth is separate.',
    'The 12-channel quadrature is an approximation to a continuous spectrum.',
  ],
  implementations: {
    reference: 'science/atmosphere/transport/transmittance.ts (float64 columns)',
    gpu: 'rendering/transmittance.ts + rendering/shaders/transmittance.frag.glsl (LUT)',
  },
  validation: [
    {
      test: 'tests/e2e/spectral.spec.ts: 12-channel GPU transmission',
      metric: 'Absolute spectral transmission difference at the declared LUT fixtures',
      fixtureTolerance: 0.002,
    },
  ],
} satisfies ScientificModelSpecification);

export const MULTIPLE_SCATTERING_MODEL = Object.freeze({
  id: 'stellune.multiple-scattering-closure/v1',
  inputs: 'Optical atmosphere, altitude in km and solar zenith cosine',
  outputs: 'Spectral multiple-scattering response per incident irradiance, sr^-1',
  assumptions: [
    'Isotropic multiple-scattering closure, not a general 3D radiative-transfer solver.',
    'Reference angular integration and real-time half-float LUT share physical conventions.',
  ],
  implementations: {
    reference: 'science/atmosphere/reference/multiple-scattering.ts',
    gpu: 'rendering/physicalSky.ts + rendering/shaders/multiscatter.frag.glsl',
  },
  validation: [
    {
      test: 'tests/e2e/spectral.spec.ts: GPU multiple-scattering closure',
      metric: 'Relative spectral difference at the declared nonzero-radiance fixtures',
      fixtureTolerance: 0.08,
    },
  ],
} satisfies ScientificModelSpecification);

export const OBSERVATION_GEOMETRY_MODEL = Object.freeze({
  id: 'stellune.topocentric-observation/v1',
  inputs: 'POSIX UTC, geodetic latitude/longitude in degrees, observer height in meters',
  outputs: 'Topocentric HOR-EUS directions, AU positions, W m^-2 nm^-1 source irradiance',
  assumptions: [
    'Astronomy Engine fallback; optional NAIF type 2/3 SPK and text PCK/LSK.',
    'Refraction changes apparent directions; physical light and occlusion geometry stay unrefracted.',
    'A one-second ephemeris sampling interval is a time policy, not a certified angular bound.',
  ],
  implementations: {
    reference: 'observation/pipeline/model.ts',
    realtime: 'runtime/simulation/sampler.ts',
  },
  validation: [
    {
      test: 'tests/model.test.ts: cached ephemerides retain smooth orientation',
      metric: 'Absolute altitude difference in degrees at the declared 500 ms fixtures',
      fixtureTolerance: 0.001,
    },
  ],
} satisfies ScientificModelSpecification);
