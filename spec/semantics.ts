// The semantic contract. Every quantity that crosses a layer boundary is defined here once: what it means, in which
// frame, unit and time scale, what it includes and leaves out, which independent oracle judges it, and how far from
// that oracle it may be. The meaning is frozen in spec/freeze.json (`pnpm freeze`); tests/semantics.test.ts fails when
// the data, this file and the freeze disagree, and a change of meaning is refused unless its version is bumped.
//
// A tolerance is never chosen. It is the sum of four terms, each justified on its own:
//
//   ε_allowed = ε_source + ε_model + ε_numeric + ε_approximation
//
// Only the last three are Stellune's own error. The oracle's uncertainty and conventions (ε_source) widen the
// comparison but never excuse Stellune: a requirement, where one applies, bounds the own error alone.
//
// Oracles are ranked. A reference implements the same definition independently (ERFA/SOFA, JPL Horizons, the CIE
// tables, an analytic result). A measurement is reality observed. A peer is another model of the same thing
// (Horizons' standard refraction, Allen's lunar phase curve, Stellarium): it finds differences and never proves
// correctness. An invariant is a property that holds for every input.
//
// Keep this file free of runtime TypeScript (enums, parameter properties): the checks load it with strip-types.
import { centrePixelAngle } from '../src/render/projection.ts';

export type Layer = 'time' | 'earth' | 'astrometry' | 'photometry' | 'atmosphere' | 'eye' | 'display';

/**
 * How a term is known. Derived: from a published bound or arithmetic. Measured: the residual observed against the
 * oracle, with the instant or case named. Allocated: a reserve not yet separated from the other terms; each one is
 * debt, listed by tests/semantics.test.ts.
 */
export type Basis = 'derived' | 'measured' | 'allocated';
export interface Term {
  readonly value: number;
  readonly basis: Basis;
  readonly note: string;
}
export interface Budget {
  /** The oracle's own uncertainty, rounding and conventions that differ from ours. */
  readonly source?: Term;
  /** Physics that Stellune leaves out or models differently from reality. */
  readonly model?: Term;
  /** Floating point, quadrature and discretization of the float64 implementation. */
  readonly numeric?: Term;
  /** Deliberate shortcuts: truncated series, band grids, lookup tables, float32 and half floats on the GPU. */
  readonly approximation?: Term;
}
export const TERMS = ['source', 'model', 'numeric', 'approximation'] as const;
export const OWN_TERMS = ['model', 'numeric', 'approximation'] as const;

export type OracleKind = 'reference' | 'measurement' | 'peer' | 'invariant';
export interface Oracle {
  readonly kind: OracleKind;
  readonly name: string;
  /** The frozen copy the comparison reads (a path in INPUTS). */
  readonly snapshot?: string;
}

export interface Observable {
  /** Bump when the meaning changes. Results under different versions are not comparable. */
  readonly version: number;
  readonly layer: Layer;
  readonly meaning: string;
  readonly unit: string;
  readonly frame?: keyof typeof FRAMES;
  readonly time?: keyof typeof TIME;
  /** True when the value lives on the 16-band grid (SPECTRUM is part of its meaning). */
  readonly spectral?: boolean;
  readonly includes: readonly string[];
  readonly excludes: readonly string[];
  /** Where it is computed. */
  readonly producer: string;
  readonly oracles: readonly Oracle[];
  /** How the difference from the oracle is measured; the budget is in this unit. */
  readonly error: { readonly metric: string; readonly unit: string };
  readonly budget: Budget;
  /** Subjects or sub-metrics whose terms differ. A case replaces the terms it names and keeps the others. */
  readonly cases?: Readonly<Record<string, Budget>>;
  /** Upper bound on the own error (model + numeric + approximation) of every case, in the error unit. */
  readonly requirement?: { readonly value: number; readonly reason: string };
  /** The file that enforces the budget through tolerance(id). Absent: not verified yet. */
  readonly check?: string;
}

export const FRAMES = {
  ICRS: 'International Celestial Reference System: barycentric, the axes of JPL DE440s (NAIF "J2000") and of the star catalogue.',
  GCRS: 'ICRS axes at the geocentre. Topocentric apparent directions are expressed on these axes before the Earth turns them.',
  EME2000:
    'The mean equator and equinox of J2000.0 at the geocentre: GCRS less the frame bias, 0.023″ (IERS Conventions 2010, 5.4.4).',
  ITRS: 'Earth-fixed: GCRS through IAU 2006 frame bias and precession, IAU 2000B nutation, GAST of UT1 and polar motion (xp, yp; s′ omitted).',
  ENU: 'East, North, Up at the site: the WGS84 geodetic normal basis of the ITRS at latitude, east longitude and ellipsoidal height. Azimuth from north toward east.',
  BODY: 'IAU/WGCCRE body-fixed axes (PCK00011): +Z the north pole, the prime meridian at W.',
  SCREEN:
    'Canvas backing-store pixels, x right, y down, centres at +0.5, through the projection family ρ = k·tan(θ/k) of src/render/projection.ts; the field of view is vertical.',
} as const;

export const TIME = {
  UTC: 'The application clock: POSIX milliseconds, so no leap-second instant exists. ΔAT from NAIF0012; the last offset is held for later dates.',
  TT: 'TAI + 32.184 s. Before 1972: UT1 + ΔT from the Espenak–Meeus polynomials, with UTC taken as UT1.',
  TDB: 'TT plus periodic terms (Fairhead & Bretagnon); the ephemeris argument.',
  UT1: 'UTC + DUT1, with DUT1 an input (IERS Bulletin A; 0 when absent); the Earth rotation argument.',
} as const;

export const SPECTRUM =
  '16 bands of 25 nm on [380, 780] nm. A band value is the mean of the spectral quantity over the band, per nm. ' +
  'CIE weights are band integrals of the 1931 2° observer and the 1951 scotopic V′(λ); Km = 683 lm/W, K′m = 1700 lm/W.';

const ARCSEC = Math.PI / 180 / 3600;
export const DEEPEST_VIEW = { fovDeg: 0.002, rows: 2160 } as const;
/** Keep the original absolute astrometry budget at the 0.2° reference sampling. */
const REFERENCE_PIXEL_ARCSEC = centrePixelAngle((0.2 * Math.PI) / 180, DEEPEST_VIEW.rows) / ARCSEC;
/** How far a disc may land from where it belongs on screen, in pixels: the limb geometry's own bound. */
export const SCREEN_POSITION_PX = 0.15;

const TRANSFER = 'tests/fixtures/transfer.json';
const SUNLIGHT = 'tests/fixtures/sunlight.json';
const WHIPPLE = 'tests/fixtures/whipple.json';
const AIRLUSI = 'tests/fixtures/airlusi.json';
const PARANAL = 'tests/fixtures/paranal-extinction.json';
const HORIZONS = 'tests/fixtures/horizons.json';
const STARS = 'tests/fixtures/stars.json';
const PLANET_PHOTOMETRY = 'tools/data/planet-photometry.ts';
const PLANET_COLOURS = 'tests/fixtures/planet-colours.json';
const ECLIPSE_CANON = 'tests/fixtures/eclipse-canon.json';
const ISS = 'tests/fixtures/iss.json';
const ISS_ORBIT = 'tests/fixtures/iss.sorb';
const ISS_BURN = 'tests/fixtures/iss-burn.oem';
const OUTER = {
  model: {
    value: 0.04,
    basis: 'allocated',
    note: "DE440s holds only the system barycentre and Horizons gives the planet centre (Titan alone moves Saturn's by up to ~290 km); Horizons also uses DE441. Worst residual 0.078–0.082″ against 0.053″ for bodies with neither; not yet separated.",
  },
} as const;

export const OBSERVABLES = {
  'time.scales': {
    version: 1,
    layer: 'time',
    meaning:
      'TT, TDB and UT1 of one UTC instant and DUT1. Every physical quantity is a function of this instant alone, never of the frames or steps that led to it.',
    unit: 's',
    time: 'UTC',
    includes: ['leap seconds 1972–2017 (NAIF0012)', 'periodic TDB − TT', 'DUT1 as given'],
    excludes: ['leap seconds announced after NAIF0012', 'any UT1 prediction'],
    producer: 'src/astro/time.ts instant',
    oracles: [
      { kind: 'reference', name: 'USNO Circular 179 eq. 2.6 (Fairhead & Bretagnon 1990 series)' },
      { kind: 'reference', name: 'IERS Bulletin C leap-second table' },
    ],
    error: { metric: 'TDB − TT against the series, worst over 1972–2100', unit: 's' },
    budget: {
      source: {
        value: 1e-5,
        basis: 'derived',
        note: 'The seven-term series is good to about 10 µs over 1600–2200 (Kaplan 2005).',
      },
      approximation: {
        value: 4.5e-5,
        basis: 'measured',
        note: "Two terms: 22 µs on sin 2g where the series has 14 µs, and Jupiter's 22 µs term left out. Worst 43 µs (2097); it moves the Moon by < 3e-5″.",
      },
    },
    requirement: {
      value: 1e-3,
      reason:
        'One millisecond moves the Moon, the fastest body (0.6″/s), by 0.0006″: about 1 % of the astrometric requirement.',
    },
    check: 'tests/astro.test.ts',
  },

  'earth.rotation': {
    version: 1,
    layer: 'earth',
    meaning: 'The Earth rotation angle follows UT1 = UTC + DUT1 from IERS, and the sky turns with it.',
    unit: 'rad',
    frame: 'ITRS',
    time: 'UT1',
    includes: [
      'ERA(UT1)',
      'the IAU 2006 GMST polynomial in TT',
      'the equation of the equinoxes with its two largest complementary terms',
    ],
    excludes: ['an Earth orientation service: DUT1, xp and yp are inputs, 0 when absent'],
    producer: 'src/astro/earth.ts earthOrientation',
    oracles: [
      { kind: 'measurement', name: 'IERS finals2000A (rapid service)', snapshot: HORIZONS },
      { kind: 'reference', name: 'JPL Horizons sidereal time and body places', snapshot: HORIZONS },
    ],
    error: {
      metric:
        'UT1 fitted to the nine Horizons bodies, minus IERS UT1 and the meridian turn of polar motion; final EOP only',
      unit: 'ms of UT1',
    },
    budget: {
      source: {
        value: 5,
        basis: 'allocated',
        note: "Horizons interpolates IERS values its own way, and the fit also absorbs the bodies' residual directions. Measured −3.5 ms (Tromsø); 5 ms turns the sky by 0.08″.",
      },
    },
    check: 'tests/reference.test.ts',
  },

  'body.direction': {
    version: 1,
    layer: 'astrometry',
    meaning:
      "Unit vector from the observer toward where the body's centre appears without an atmosphere: the topocentric apparent place.",
    unit: 'unit vector',
    frame: 'ENU',
    time: 'TDB',
    includes: [
      'light time, iterated',
      'solar light deflection, bounded inside the disc as ERFA ldsun',
      'relativistic aberration by the barycentric velocity of the site, diurnal motion included',
      'topocentric parallax',
      'precession, nutation, Earth rotation',
      'polar motion when xp and yp are given',
    ],
    excludes: [
      'refraction (refraction.elevation)',
      'light deflection by the planets',
      'the planet centre for Jupiter to Neptune: DE440s gives the system barycentre',
    ],
    producer: 'src/astro/sky.ts observeSky',
    oracles: [{ kind: 'reference', name: 'JPL Horizons, quantity 4, airless', snapshot: HORIZONS }],
    error: { metric: 'great-circle separation, worst over sites and instants', unit: 'arcsec' },
    budget: {
      source: {
        value: 0.06,
        basis: 'measured',
        note: "Horizons' Earth orientation differs by convention: polar motion as a turn of the meridian only, and its own UT1 and pole after the last IERS values. Common to all bodies at an instant: up to 0.053″ (predicted 2027 EOP), and 0.021″ for the closest body at every Tromsø instant, where the turn grows with tan φ.",
      },
      model: {
        value: 0.001,
        basis: 'derived',
        note: 'IAU 2000B nutation is within 1 mas of 2000A over 1995–2050 (McCarthy & Luzum 2003).',
      },
      numeric: {
        value: 0.0001,
        basis: 'derived',
        note: 'float64 throughout (~1e-11″ per operation). The same chain matches ERFA to 0.0004″ (star.direction).',
      },
      approximation: {
        value: 0.0001,
        basis: 'derived',
        note: 'The truncated TDB (time.scales) moves the Moon by < 3e-5″.',
      },
    },
    cases: { jupiter: OUTER, saturn: OUTER, uranus: OUTER, neptune: OUTER },
    requirement: {
      value: SCREEN_POSITION_PX * REFERENCE_PIXEL_ARCSEC,
      reason: '0.15 px at 0.2° or 0.6 px at 0.05° on 2160 rows.',
    },
    check: 'tests/reference.test.ts',
  },

  'body.distance': {
    version: 1,
    layer: 'astrometry',
    meaning: 'Geometric distance from the observer to the body at the light-time retarded epoch.',
    unit: 'km',
    time: 'TDB',
    includes: ['light time'],
    excludes: ['the planet centre for Jupiter to Neptune (system barycentre)'],
    producer: 'src/astro/apparent.ts apparentBody',
    oracles: [{ kind: 'reference', name: 'JPL Horizons, quantity 20', snapshot: HORIZONS }],
    error: { metric: 'relative difference, worst', unit: '1' },
    budget: {
      source: {
        value: 3e-8,
        basis: 'allocated',
        note: "Horizons' DE441 and site geometry: the Moon differs by 1.5e-8 (6 m); the Sun and the inner planets by < 1e-10.",
      },
    },
    cases: {
      jupiter: {
        model: {
          value: 5e-7,
          basis: 'allocated',
          note: 'Barycentre against centre, DE440s against DE441, along the line of sight: Uranus 3.6e-7 (~1000 km), Saturn 2.1e-7.',
        },
      },
      saturn: { model: { value: 5e-7, basis: 'allocated', note: 'As for Jupiter.' } },
      uranus: { model: { value: 5e-7, basis: 'allocated', note: 'As for Jupiter.' } },
      neptune: { model: { value: 5e-7, basis: 'allocated', note: 'As for Jupiter.' } },
    },
    check: 'tests/reference.test.ts',
  },

  'body.angularRadius': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'α = asin(R/d): R the PCK00011 equatorial radius (the Sun 695700 km, the photosphere), d = body.distance. A body occupies every ray within α of its centre, at every FOV and resolution.',
    unit: 'rad',
    includes: ['the exact asin, not R/d'],
    excludes: ['oblateness', 'the displayed floor of the Sun and the Moon in wide views (display only, src/render/display.ts)'],
    producer: 'src/astro/sky.ts observeSky',
    oracles: [{ kind: 'reference', name: 'JPL Horizons, quantity 13', snapshot: HORIZONS }],
    error: { metric: 'relative difference of the diameter, worst', unit: '1' },
    budget: {
      source: {
        value: 5e-7,
        basis: 'measured',
        note: 'Horizons prints diameters to 0.001″ for the Sun and the Moon (≤ 2.8e-7 of them); Mercury and Venus differ by ≤ 4.1e-7 with exact ranges.',
      },
      model: { value: 3e-8, basis: 'allocated', note: 'Inherits body.distance.' },
    },
    cases: {
      jupiter: { model: { value: 5e-7, basis: 'allocated', note: 'Inherits body.distance.' } },
      saturn: { model: { value: 5e-7, basis: 'allocated', note: 'Inherits body.distance.' } },
      uranus: { model: { value: 5e-7, basis: 'allocated', note: 'Inherits body.distance.' } },
      neptune: { model: { value: 5e-7, basis: 'allocated', note: 'Inherits body.distance.' } },
    },
    check: 'tests/reference.test.ts',
  },

  'body.phase': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'Phase angle g (Sun–body–observer, at the retarded epoch) and the illuminated fraction of a sphere, (1 + cos g)/2.',
    unit: '1',
    includes: ['light time to the body and from the Sun'],
    excludes: ['oblateness', 'the terminator shape on the surface map'],
    producer: 'src/astro/sky.ts observeSky',
    oracles: [{ kind: 'reference', name: 'JPL Horizons, quantity 10', snapshot: HORIZONS }],
    error: { metric: 'illuminated fraction, worst difference', unit: 'percentage points' },
    budget: {
      source: {
        value: 0.01,
        basis: 'allocated',
        note: "Horizons' convention for the Sun–target–observer angle; measured 0.007 points (Mercury). Not separated.",
      },
    },
    check: 'tests/reference.test.ts',
  },

  'planet.magnitude': {
    version: 1,
    layer: 'photometry',
    meaning:
      'Visual magnitude V of a planet seen from the site: Mallama & Hilton (2018) in r, Δ, phase angle and the sub-observer and subsolar latitudes.',
    unit: 'mag',
    includes: ["Saturn's rings (eq. 10)", "Uranus' latitude term", "Neptune's secular brightening"],
    excludes: [
      "Mars' tabulated orbital and sub-Earth longitude corrections",
      'atmospheric extinction (applied by the atmosphere)',
    ],
    producer: 'src/astro/bodies.ts planetMagnitude',
    oracles: [{ kind: 'reference', name: 'JPL Horizons, quantity 9 (the same model)', snapshot: HORIZONS }],
    error: { metric: 'difference, worst', unit: 'mag' },
    budget: {
      source: { value: 0.0005, basis: 'derived', note: 'Printed to 0.001 mag.' },
      approximation: {
        value: 0.0015,
        basis: 'allocated',
        note: "Horizons' evaluation of the same formulas from its own geometry; measured 0.001.",
      },
    },
    cases: {
      mars: {
        model: {
          value: 0.118,
          basis: 'measured',
          note: 'The longitude corrections (±0.1 mag) are not applied; measured 0.106.',
        },
      },
    },
    check: 'tests/reference.test.ts',
  },

  'planet.spectrum': {
    version: 2,
    layer: 'photometry',
    meaning:
      "Shape of a planet's spectrum: sunlight times the measured reflectance of its whole disc, for Venus and Mars at the phase of the moment (planet.phaseColour). Its scale is planet.magnitude. Sources, dates and what was refused: spec/planets.md.",
    unit: 'W m⁻² nm⁻¹, for V = 0',
    spectral: true,
    includes: [
      'Jupiter, Saturn without its rings, Uranus and Neptune as of July 1995',
      'Mercury, Venus and Mars as the mean of their photometry, reduced to phase 0',
      'change of colour with phase for Venus and Mars',
    ],
    excludes: [
      'change of colour with phase for the other planets',
      'change of colour with rotation, season and weather',
      "the colour of Saturn's rings",
      'colour across the disc',
    ],
    producer: 'tools/build-planets.mts, src/physics/sources.ts planetSpectrumV0',
    oracles: [
      {
        kind: 'measurement',
        name: 'Mallama, Krobusek & Pavlov (2017), geometric albedos of the disc in 12 passbands. For Mercury, Venus and Mars it is also the input, so that only the tabulation is tested.',
        snapshot: PLANET_PHOTOMETRY,
      },
    ],
    error: { metric: 'Δu′v′ (CIE 1976) of the light outside the atmosphere', unit: '1' },
    budget: {
      approximation: {
        value: 0.0005,
        basis: 'measured',
        note: 'A band mean against the value at its centre; 0.0003 for Mercury and Mars.',
      },
    },
    cases: {
      jupiter: {
        source: {
          value: 0.002,
          basis: 'measured',
          note: 'Other epochs, and methane bands between the passbands; 0.0018.',
        },
      },
      saturn: {
        source: {
          value: 0.006,
          basis: 'measured',
          note: 'The same, and the rings: edge on in 1995, removed by a model in the photometry; 0.0055.',
        },
      },
      uranus: {
        source: {
          value: 0.0045,
          basis: 'measured',
          note: 'Other epochs, and methane bands between the passbands; 0.0039.',
        },
      },
      neptune: {
        source: {
          value: 0.002,
          basis: 'measured',
          note: 'Other epochs, and methane bands between the passbands; 0.0017.',
        },
      },
    },
    check: 'tests/planets.test.ts',
  },

  'planet.phaseColour': {
    version: 1,
    layer: 'photometry',
    meaning:
      "Change of a planet's colour with its phase angle: how much more the magnitude in a band has changed since phase 0 than the magnitude V. Polynomials of Mallama, Krobusek & Pavlov (2017), tables A-2.2 (Venus) and A-4.2 (Mars), joined by straight lines between the effective wavelengths of U, B, V, R and I. Beyond the phases they hold for, 165° and 50°, the colour stays.",
    unit: 'mag',
    spectral: true,
    includes: ['Venus, 0–165°', 'Mars, 0–50°: all that is seen from the Earth'],
    excludes: [
      'Mercury: the source takes one phase function for all bands',
      'the giants: at most 12° of phase, not looked at',
      'rotation, season and dust of Mars',
      'colour across the disc',
    ],
    producer: 'tools/build-planets.mts, src/physics/sources.ts planetIrradianceInto',
    oracles: [
      {
        kind: 'measurement',
        name: 'Irvine et al. (1968), Venus at Boyden 1963–64: from phases of 44–50° to 115–118°, at 457 and 501 nm and in B',
        snapshot: PLANET_COLOURS,
      },
      {
        kind: 'measurement',
        name: 'Young (1974), Mars in B−V, 1954–65: from 10° to 40°',
        snapshot: PLANET_COLOURS,
      },
    ],
    error: { metric: 'change of m − V between the two phases, drawn minus measured', unit: 'mag' },
    budget: {
      source: {
        value: 0.026,
        basis: 'derived',
        note: 'Standard errors of the transformation to B and to V, 0.017 and 0.020, in quadrature.',
      },
      model: {
        value: 0.025,
        basis: 'measured',
        note: 'The polynomials against the mean of 7 and of 14 observations: 0.043 in B, 0.018 at 457 nm, 0.014 at 501 nm, less the term above.',
      },
    },
    cases: {
      violet: {
        model: {
          value: 0.12,
          basis: 'measured',
          note: 'Below B the source sets the polynomial of U equal to that of B for want of a measurement. At 415 nm Venus changed by 0.25 mag and not 0.11.',
        },
      },
      mars: {
        source: {
          value: 0.02,
          basis: 'derived',
          note: 'The four solutions of Young give 0.064–0.083 mag.',
        },
        model: { value: 0.005, basis: 'measured', note: 'Against their mean: 0.009, less the spread above.' },
      },
    },
    check: 'tests/planets.test.ts',
  },

  'sun.irradiance': {
    version: 1,
    layer: 'photometry',
    meaning:
      'Spectral irradiance of the Sun at the top of the atmosphere at the actual distance: the ASTM G173 extraterrestrial spectrum divided by r².',
    unit: 'W m⁻² nm⁻¹',
    spectral: true,
    includes: ['the actual Sun–observer distance'],
    excludes: ['solar variability', 'spectral structure finer than a band'],
    producer: 'src/physics/sources.ts solarIrradiance',
    oracles: [{ kind: 'reference', name: 'JPL Horizons solar V magnitude', snapshot: HORIZONS }],
    error: {
      metric: 'V of the spectrum (V0 = 3.631e-11 W m⁻² nm⁻¹ at 550 nm, ȳ-weighted) minus Horizons',
      unit: 'mag',
    },
    budget: {
      source: {
        value: 0.02,
        basis: 'allocated',
        note: 'Horizons scales one adopted solar V; published values span −26.74 to −26.76.',
      },
      approximation: {
        value: 0.01,
        basis: 'allocated',
        note: 'V through the ȳ-weighted bands instead of the Johnson V passband. Measured −0.011 in all.',
      },
    },
    check: 'tests/reference.test.ts',
  },

  'spectrum.bands': {
    version: 1,
    layer: 'photometry',
    meaning:
      'The band grid preserves photometry: band means of a spectrum against band-integrated CIE weights reproduce the full-resolution integral.',
    unit: '1',
    spectral: true,
    includes: ['CIE 1931 2° X, Y, Z', 'CIE 1951 V′'],
    excludes: ['light below 380 nm or above 780 nm'],
    producer: 'tools/build-spectral.mts → src/physics/spectralData.ts',
    oracles: [{ kind: 'reference', name: 'ASTM G173-03 ETR × CIE 1931 on the original 0.5/1 nm grid' }],
    error: { metric: 'relative illuminance; chromaticity x and y', unit: '1 (illuminance); xy (chromaticity)' },
    budget: {
      approximation: {
        value: 2e-4,
        basis: 'allocated',
        note: 'Trapezoidal 25 nm band means against the 0.5/1 nm grid.',
      },
    },
    cases: { chromaticity: { approximation: { value: 4e-4, basis: 'allocated', note: 'As above, for x and y.' } } },
    check: 'tests/display.test.ts',
  },

  'moon.spectrum': {
    version: 2,
    layer: 'photometry',
    spectral: true,
    meaning:
      'Topocentric lunar irradiance reconstructed at the seven visible Whipple wavelengths from the lunar to solar flux ratio.',
    unit: 'µW m⁻² nm⁻¹',
    includes: [
      '2012-11-30 11:40:43 UT (waning, ~25°)',
      '3 nm Gaussian approximation to the spectrometer response',
      'the air-LUSI SI scale (moon.airlusi), taken from other nights and another instrument',
    ],
    excludes: ['atmospheric extinction', 'phase angles outside this observation'],
    producer: 'src/render/state.ts updateLighting',
    oracles: [{ kind: 'measurement', name: 'Cramer et al. (2013), NIST JRES 118.020, Table 1', snapshot: WHIPPLE }],
    error: { metric: 'absolute fractional residual per wavelength', unit: '1' },
    budget: {
      source: {
        value: 0.0085,
        basis: 'derived',
        note: 'Maximum reported standard uncertainty of the seven visible samples.',
      },
      model: {
        value: 0.04,
        basis: 'measured',
        note: 'On the air-LUSI scale: mean +0.28%, −1.7…+3.1% per wavelength (ROLO spectral shape). Raw ROLO was −6.55% (−8.4…−3.9%).',
      },
    },
    check: 'tests/transfer.test.ts',
  },

  'moon.airlusi': {
    version: 1,
    layer: 'photometry',
    spectral: true,
    meaning:
      'Disk-equivalent lunar reflectance per band at the four air-LUSI 2022 geometries (waxing, 13°–60°), and its ȳ × solar-weighted mean per night.',
    unit: '1',
    includes: [
      'ROLO 311g on the air-LUSI SI scale (moon.ts SI_SCALE, taken from these nights)',
      'libration and solar selenographic longitude as measured',
    ],
    excludes: [
      'the waning side and phases outside 13°–60° (Whipple, moon.spectrum, is the independent check)',
      'phase angles below 10°, where LIME sees a possible phase effect',
    ],
    producer: 'src/physics/moon.ts lunarReflectance',
    oracles: [
      { kind: 'measurement', name: 'NIST air-LUSI 2022, Woodward et al., doi:10.18434/mds2-3397', snapshot: AIRLUSI },
    ],
    error: { metric: 'absolute fractional residual of the photopic-weighted mean, per night', unit: '1' },
    budget: {
      source: {
        value: 0.007,
        basis: 'derived',
        note: 'air-LUSI combined standard uncertainty (k=1), 0.55–0.73% at 417–767 nm.',
      },
      model: {
        value: 0.015,
        basis: 'measured',
        note: 'ROLO phase law against air-LUSI after one scale: the four nights spread over 2.1% (sd 0.95%); worst 1.2%.',
      },
    },
    cases: {
      band: {
        model: {
          value: 0.07,
          basis: 'measured',
          note: "ROLO's spectral shape between its filters, kept as published: −2.5% at 442–542 nm to +6.6% at 642 nm and 392 nm.",
        },
      },
    },
    check: 'tests/transfer.test.ts',
  },

  'extinction.paranal': {
    version: 2,
    layer: 'atmosphere',
    spectral: true,
    meaning:
      'Zenith extinction coefficient above Cerro Paranal per band, predicted from the hydrostatic column with the measured pressure and ozone and the default (unfitted) aerosol profile.',
    unit: 'mag/airmass',
    includes: [
      'Rayleigh, ozone and aerosol extinction above 2635 m',
      'CLEAR_SKY aerosol: boundary layer, OPAC free troposphere, stratosphere',
      'bands 392.5–667.5 nm',
    ],
    excludes: [
      'O₂ and H₂O bands (692.5 nm and redder)',
      'night-to-night variability',
      'the measured Ångström exponent (1.38; the model keeps 1.3)',
    ],
    producer: 'src/physics/atmosphere.ts atmosphereProfile, bandCoefficients',
    oracles: [{ kind: 'measurement', name: 'Patat et al. (2011), A&A 527, A91, Table B.1', snapshot: PARANAL }],
    error: {
      metric: 'maximum absolute difference in k; no parameter set from the extinction curve',
      unit: 'mag/airmass',
    },
    budget: {
      source: {
        value: 0.003,
        basis: 'derived',
        note: 'Largest tabulated σk in 392–678 nm (0.005 at 392.5 nm excepted; within the model term).',
      },
      model: {
        value: 0.007,
        basis: 'measured',
        note: 'Largest residual 0.0065 at the Chappuis peak (a 25 nm band against a 5 nm bin); 0.0062 at 392.5 nm. Aerosol τ(550) above the site 0.0265 against 0.0273 measured.',
      },
    },
    check: 'tests/transfer.test.ts',
  },

  'refraction.ray': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'Bending of rays in the standard dry spherical column compared with analytic hydrostatic layers and adaptive altitude quadrature.',
    unit: 'arcsec',
    includes: [
      'observer at 0, 180, 2635 or 5000 m',
      'negative apparent elevations from raised sites',
      '392.5, 542.5 and 767.5 nm',
    ],
    excludes: ['humidity and actual local weather', 'rays intersecting the surface'],
    producer: 'src/physics/refraction.ts',
    oracles: [
      {
        kind: 'reference',
        name: 'US76 analytic layers and independent quadrature of −tan Z d ln n',
        snapshot: TRANSFER,
      },
    ],
    error: {
      metric: 'maximum absolute error in bending or inverse at 542.5 nm, scaled bending at band edges (dispersion)',
      unit: 'arcsec',
    },
    budget: {
      approximation: {
        value: 0.06,
        basis: 'measured',
        note: 'Largest residual 0.052 arcsec near the depressed horizon, including interpolation.',
      },
    },
    cases: {
      dispersion: {
        approximation: {
          value: 5.5,
          basis: 'measured',
          note: 'Linear refractivity scaling differs from tracing each wavelength by up to 5.25 arcsec at −1°.',
        },
      },
    },
    check: 'tests/transfer.test.ts',
  },

  'moon.irradiance': {
    version: 4,
    layer: 'photometry',
    meaning:
      "Spectral irradiance from the Moon's disc at the top of the atmosphere: ROLO disc reflectance A(g, λ) × α² × the solar irradiance at the Moon, times the share of the disc's sunlight the Earth's shadow leaves, plus earthshine.",
    unit: 'W m⁻² nm⁻¹',
    spectral: true,
    includes: [
      'ROLO (Kieffer & Stone 2005) with the corrected sign of d2, on the air-LUSI SI scale (×1.073)',
      'libration',
      "earthshine from an Earth of measured brightness (Robinson 2025): its geometric albedo per band and its phase law to 140°, a Lambert sphere's fall beyond",
      'approximate opposition and crescent laws outside the ROLO range of 1.55°–97°',
      "the solid Earth's shadow (moon.eclipseShadow), weighted as the disc's own sunlight and judged there",
    ],
    excludes: [
      "light the Earth's atmosphere refracts into the shadow (eclipse.limb): until then the totally eclipsed Moon has earthshine only, from an Earth seen nearly new, and is black",
    ],
    producer: 'src/physics/moon.ts lunarReflectance and lunarEclipseInto, src/render/state.ts updateLighting',
    oracles: [
      { kind: 'peer', name: "JPL Horizons lunar V (Allen's empirical phase curve)", snapshot: HORIZONS },
      {
        kind: 'measurement',
        name: 'NIST Whipple absolute spectral samples, separate metric moon.spectrum',
        snapshot: WHIPPLE,
      },
    ],
    error: { metric: 'V of the spectrum minus Horizons, phase 10°–150°', unit: 'mag' },
    budget: {
      source: {
        value: 0.07,
        basis: 'allocated',
        note: "Allen's curve summarizes observations; published lunar phase curves differ by ~0.1 mag.",
      },
      model: {
        value: 0.03,
        basis: 'allocated',
        note: "ROLO's 18 filters interpolated to the bands; V through ȳ. Measured −0.041 in all on the air-LUSI scale (+0.066 on ROLO's own).",
      },
    },
    check: 'tests/reference.test.ts',
  },

  'moon.eclipseShadow': {
    version: 1,
    layer: 'photometry',
    spectral: true,
    meaning:
      "Share S_b of the Sun's flux in band b that reaches a point of the Moon past the solid Earth: the part of the solar disc seen from that point, weighted by the Sun's limb darkening in the band, over the whole disc. 1 in full sunlight, 0 in the geometric umbra.",
    unit: '1',
    frame: 'ICRS',
    time: 'TDB',
    includes: [
      'the solid Earth as the WGS84 ellipsoid about the ITRS pole of the instant',
      "the Sun's finite disc and its limb darkening per band (src/physics/sources.ts limbDarkening at the band centre)",
      'the Sun, the Earth and the point where the light leaves, passes and arrives (light time)',
    ],
    excludes: [
      "the Earth's atmosphere: light refracted into the umbra, its extinction, and the occulting layer behind the observed enlargement of the shadow (Danjon, Chauvenet); for eclipse.limb",
      'the relief of the Earth and of the Moon',
      'the gravitational deflection of sunlight by the Earth (below 1 mas at its limb)',
    ],
    producer:
      'src/physics/eclipse.ts shadowAngles, shadowInto and shadowTableInto, on the light-time geometry of src/astro/sky.ts shadowGeometry; consumed by src/physics/moon.ts lunarEclipseInto through src/render/state.ts updateLighting, and by eclipseShadow in src/render/shaders/scene.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'spec/eclipse.ts: Float64 rays from the point to the solar disc against the ellipsoid, Gauss–Legendre between the radii where the limb touches a circle',
      },
    ],
    error: { metric: 'maximum |S_b − reference| over points of the disc and bands', unit: '1' },
    budget: {
      numeric: {
        value: 1e-7,
        basis: 'measured',
        note: 'The reference against itself with nodes and samples doubled: at most 2.4e-8 over 109 points across the penumbra. Against spherical caps evaluated with 50 digits: 8e-13 (tests/eclipse.test.ts).',
      },
      approximation: {
        value: 0.0019,
        basis: 'allocated',
        note: 'Reserve for the producer and its consumers. Measured: the Earth silhouette (the ellipse cut through the Sun’s direction), 8 Gauss–Legendre nodes per piece of the disc and the tabulated limb darkening, 4.1e-4 at most over 20 304 points (Moon at 356 500, 384 400 and 406 700 km, six poles with the diagonals, every 100 km across the penumbra, every 15° around it); the disc integral of the CPU consumers, S at the centroids of 384 patches instead of every sample, 2.5e-4 against 400 × 400 samples through 2025 Mar 14; their cadence of 1 s of sky time, 2.6e-4 where the flux falls fastest (the umbral contacts), the glare cells 2.2e-5 of the disc’s flux × radius. A consumer’s disc integral is held to the tolerance less the producer’s bound, against the producer at every sample. The lunar disc on the GPU reads S from a table of 128 nodes made for the Moon’s centre: 1.6e-4 at points over the whole near side; its float32 arithmetic is not yet measured on a GPU and has the rest.',
      },
    },
    requirement: {
      value: 0.002,
      reason:
        "No more than the half-float quantization allowed on the lunar disc (scene.discs), so the shadow adds no error the disc's radiance does not already have.",
    },
    check: 'tests/eclipse.test.ts',
  },

  'moon.eclipseContacts': {
    version: 1,
    layer: 'astrometry',
    meaning:
      "Instants of the contacts of the Earth's geometric shadow (moon.eclipseShadow) with the Moon's limb as seen from the geocentre: P1 and P4, the first and last at which a point of the limb has S < 1; U1 and U4, at which a point has S = 0; U2 and U3, between which every point has S = 0.",
    unit: 's',
    time: 'TDB',
    includes: ['the limb seen from the geocentre at the light time of the Moon', 'the contacts that an eclipse has'],
    excludes: [
      "the Earth's atmosphere, as moon.eclipseShadow",
      'contacts seen from a site (the limb differs by the lunar parallax)',
      'lunar relief at the limb',
    ],
    producer:
      'src/physics/eclipse.ts shadowAngles over the geocentric limb; the instants are found by the test, as nothing in the sky needs them yet',
    oracles: [
      { kind: 'reference', name: 'Root finding on spec/eclipse.ts over the geocentric limb, an algorithm of its own' },
      {
        kind: 'peer',
        name: "NASA Five Millennium Canon of Lunar Eclipses (Espenak & Meeus 2009), in TD, after the test applies their Danjon rule: a spherical Earth of radius × (1 + 1/85 − 1/594). It checks the ephemeris and light time, never the shadow's own geometry",
        snapshot: ECLIPSE_CANON,
      },
    ],
    error: { metric: 'largest |t − t_reference| over the contacts of an eclipse', unit: 's' },
    budget: {
      approximation: {
        value: 0.5,
        basis: 'measured',
        note: 'The producer’s contacts against the reference’s, each bisected on its own (the reference to 20 ms, over ±0.06 rad of the limb about the producer’s point): 0.17 s at most over the ten contacts of 2025 Mar 14 and 2008 Aug 16. The allocation was 5 s.',
      },
    },
    cases: {
      canon: {
        source: {
          value: 5,
          basis: 'measured',
          note: 'Peer: VSOP87 and ELP-2000/85 against DE440s, ΔT as printed, and the published times rounded to the second: 3.6 s at most over the same ten contacts (U2 of 2025). The allocation was 10 s.',
        },
      },
    },
    check: 'tests/eclipse.test.ts',
  },

  'satellite.state': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'Place and velocity of an artificial satellite at an instant, from the states that those who fly it publish: the polynomial of the seventh degree through the nearest four with their velocities. It never goes across the lighting or cut-off of an engine, or from one publication into another.',
    unit: 'km and km/s',
    frame: 'EME2000',
    time: 'TT',
    includes: ['all that the publisher has: gravity, the air, planned burns', 'the instant at which it was published'],
    excludes: [
      'the error of the forecast, which grows with its age (spec/satellites.md)',
      'any place where nothing was published: it is not known there',
    ],
    producer: 'src/astro/orbit.ts Orbit.stateInto',
    oracles: [
      {
        kind: 'reference',
        name: "States of NASA's own file that the polynomial has not been given, at twice the step; the error goes as its eighth power",
        snapshot: ISS_BURN,
      },
    ],
    error: { metric: 'largest distance from a state left out, scaled to the step of the file', unit: 'm' },
    budget: {
      approximation: {
        value: 0.01,
        basis: 'measured',
        note: 'Four states with their velocities, 240 s apart: 1.91 m at 480 s, so 7.5 mm, over two hours on each side of a burn; at the ends of a flight, where the states are to one side, it is the largest.',
      },
    },
    check: 'tests/orbit.test.ts',
  },

  'satellite.place': {
    version: 1,
    layer: 'earth',
    meaning: 'Place of an artificial satellite on the axes of the Earth, from its state on those of its publisher.',
    unit: 'm',
    frame: 'ITRS',
    time: 'UTC',
    includes: ['the frame bias between EME2000 and the GCRS', 'precession, nutation, Earth rotation, the pole'],
    excludes: ['the error of the forecast'],
    producer: 'src/astro/earth.ts EME2000_TO_GCRS, earthOrientation',
    oracles: [
      {
        kind: 'reference',
        name: "NASA's own software: the instant and the longitude of an ascending node in the head of each file",
        snapshot: ISS,
      },
    ],
    error: { metric: 'distance from the node on the equator, worst over the files', unit: 'm' },
    budget: {
      source: {
        value: 8,
        basis: 'measured',
        note: '7.8 m at most over 12 files from 2022 to 2026, the median 2.6 m: NASA prints the instant to 1 ms, which is 7.7 m of the way, and has precession and nutation of its own. Its longitudes are of UT1 = UTC and a pole that stands still, and so are compared; with the true ones they would be up to 58 m away.',
      },
    },
    check: 'tests/satellite.test.ts',
  },

  'satellite.direction': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'Unit vector from the observer toward where an artificial satellite appears without an atmosphere: the topocentric apparent place.',
    unit: 'unit vector',
    frame: 'ENU',
    time: 'UTC',
    includes: [
      'light time, iterated',
      'aberration by the turning of the site with the Earth; the motion around the Sun, which the satellite shares, displaces nothing',
      'the frame bias between EME2000 and the GCRS',
      'precession, nutation, Earth rotation; UT1 and the pole when they are given',
    ],
    excludes: [
      'refraction (refraction.elevation)',
      'the error of the forecast',
      'the size of the satellite: this is the point that the publisher follows',
    ],
    producer: 'src/astro/satellite.ts observeSatellite',
    oracles: [
      {
        kind: 'reference',
        name: 'JPL Horizons, quantity 4, airless, with the vectors of its own trajectory',
        snapshot: ISS,
      },
    ],
    error: { metric: 'great-circle separation, worst over three sites and a day', unit: 'arcsec' },
    budget: {
      source: {
        value: 0.3,
        basis: 'measured',
        note: '0.24″ at most over 105 places above the horizons of Kyiv, Quito and Tromsø on 2026-12-30, and 0.6 m in range. Horizons turns the horizon and the north of a site by the meridian alone when the pole moves, which makes up to 1″; the test puts ours on the same axes.',
      },
    },
    check: 'tests/satellite.test.ts',
  },

  'satellite.sunlight': {
    version: 1,
    layer: 'photometry',
    spectral: true,
    meaning:
      "Share S_b of the Sun's flux in band b that reaches an artificial satellite past the solid Earth, as moon.eclipseShadow has it for a point of the Moon.",
    unit: '1',
    frame: 'GCRS',
    time: 'TDB',
    includes: [
      'the solid Earth as the WGS84 ellipsoid about the ITRS pole of the instant, seen from where the satellite is',
      "the Sun's finite disc and its limb darkening per band",
      'the light time and the aberration of the Sun',
    ],
    excludes: [
      "the Earth's atmosphere: refraction at the limb, which brings light some seconds into the shadow, and what it takes from that light",
      'the light of the Earth and of the Moon',
    ],
    producer: 'src/physics/eclipse.ts nearShadowAngles and shadowInto, consumed by src/astro/satellite.ts',
    oracles: [
      {
        kind: 'reference',
        name: 'spec/eclipse.ts: Float64 rays from the point to the solar disc against the ellipsoid',
      },
    ],
    error: { metric: 'maximum |S_b − reference| over places around the Earth and bands', unit: '1' },
    budget: {
      approximation: {
        value: 2.5e-5,
        basis: 'measured',
        note: '2.1e-5 at most over 1680 places in the penumbra, 200 to 36 000 km up, with four poles and every 30° around: the limb as a circle with the radius that it has toward the Sun, and 8 nodes per piece of the disc. With the silhouette that is seen from infinity, as for the Moon, the limb would be up to 0.45° off at 400 km.',
      },
    },
    check: 'tests/satellite.test.ts',
  },

  'satellite.pass': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'The instants at which an artificial satellite comes over an airless elevation and goes under it, and those between them at which the centre of the Sun crosses the limb of the solid Earth for it.',
    unit: 's',
    time: 'UTC',
    includes: [
      'every pass that lasts a second',
      'passes that have begun before the time that is searched, or end after it',
    ],
    excludes: ['refraction', 'how dark the sky is, and how bright the satellite', 'the error of the forecast'],
    producer: 'src/astro/passes.ts passes',
    oracles: [
      {
        kind: 'reference',
        name: 'The elevation looked at every second of a day from three sites',
        snapshot: ISS_ORBIT,
      },
      { kind: 'reference', name: 'spec/eclipse.ts: all, half and none of the Sun around each edge of the shadow' },
      {
        kind: 'peer',
        name: "NASA's list of sightings for cities, to the minute and the degree, from the trajectory used here",
        snapshot: ISS,
      },
    ],
    error: { metric: 'largest difference of an instant', unit: 's' },
    budget: {
      approximation: {
        value: 0.002,
        basis: 'measured',
        note: '1.6 ms at most over 40 risings and settings at three sites, over 0° and 10°: the instants are bisected to 1 ms, and the look every second is taken as straight between two seconds.',
      },
    },
    cases: {
      sightings: {
        source: {
          value: 15,
          basis: 'measured',
          note: 'Beside the minute that NASA cuts its times to: up to 14 s where a sighting begins at the edge of the shadow, which NASA has later; under 1 s where it begins at 10°.',
        },
      },
    },
    check: 'tests/satellite.test.ts',
  },

  'refraction.elevation': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      "Apparent elevation of an airless direction: a ray integrated through the site's own air column (Bouguer invariant), tabulated per place at 542.5 nm; other bands scale by refractivity.",
    unit: 'rad',
    frame: 'ENU',
    includes: [
      'the hydrostatic US1976 column from the site height',
      'rays below the astronomical horizon from an elevated site',
      'dispersion',
    ],
    excludes: ['humidity and local weather', 'horizontal gradients, mirages, inversions'],
    producer: 'src/physics/refraction.ts refractionTable',
    oracles: [
      { kind: 'peer', name: "JPL Horizons 'REFRACTED' (one standard atmosphere)", snapshot: HORIZONS },
      { kind: 'reference', name: 'US76 analytic column, separate metric refraction.ray', snapshot: TRANSFER },
    ],
    error: { metric: 'difference relative to the refraction itself, the rising Sun at Kyiv', unit: '1' },
    budget: {
      source: {
        value: 0.04,
        basis: 'allocated',
        note: "Horizons' refraction is a formula for one standard atmosphere; ours is integrated through the site's column.",
      },
      model: { value: 0.01, basis: 'allocated', note: 'Dry air; measured 4.3 % in all above 2°.' },
    },
    cases: {
      horizon: {
        source: { value: 0.06, basis: 'allocated', note: 'Below 2° the two atmospheres diverge most.' },
        model: { value: 0.02, basis: 'allocated', note: 'Measured 4.8 % in all.' },
      },
    },
    check: 'tests/reference.test.ts',
  },

  'star.direction': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'Apparent airless direction of a catalogue star at the instant: J2000 ICRS direction moved in a straight line in space (radial velocity 0), then annual parallax, solar deflection, aberration and the Earth.',
    unit: 'unit vector',
    frame: 'ENU',
    time: 'TDB',
    includes: [
      'space motion from J2000.0',
      'annual parallax',
      'solar deflection',
      'relativistic aberration',
      'polar motion when given',
    ],
    excludes: ['radial velocity (perspective acceleration)', 'binary orbits', 'refraction'],
    producer: 'src/astro/sky.ts starDirection',
    oracles: [{ kind: 'reference', name: 'astropy / ERFA (IAU SOFA), IAU 2006/2000A', snapshot: STARS }],
    error: { metric: 'great-circle separation, worst', unit: 'arcsec' },
    budget: {
      source: {
        value: 0.0001,
        basis: 'allocated',
        note: 'astropy interpolates IERS itself; the fixture stores the UT1 and pole it used and the test feeds them back.',
      },
      model: { value: 0.001, basis: 'derived', note: 'IAU 2000B against the 2000A of astropy: ≤ 1 mas.' },
      numeric: { value: 0.0001, basis: 'derived', note: 'float64 after the float32 catalogue, which both sides read.' },
      approximation: {
        value: 0.0001,
        basis: 'allocated',
        note: 'Time argument of the space motion (TDB years). Measured 0.0004″ in all.',
      },
    },
    requirement: { value: SCREEN_POSITION_PX * REFERENCE_PIXEL_ARCSEC, reason: 'As body.direction.' },
    check: 'tests/reference.test.ts',
  },

  'star.direction.gpu': {
    version: 1,
    layer: 'astrometry',
    meaning:
      'star.direction computed for every star and frame on the GPU, in float32, from the same records (points.wgsl), before refraction.',
    unit: 'unit vector',
    frame: 'ENU',
    time: 'TDB',
    includes: ['as star.direction'],
    excludes: ['as star.direction'],
    producer: 'src/render/shaders/points.wgsl',
    oracles: [{ kind: 'reference', name: 'star.direction (float64 CPU)' }],
    error: { metric: 'great-circle separation, worst over the catalogue', unit: 'arcsec' },
    budget: {
      approximation: {
        value: 0.05,
        basis: 'allocated',
        note: 'float32 unit vectors resolve ~0.01″; motion and parallax are added in float32.',
      },
    },
    requirement: { value: SCREEN_POSITION_PX * REFERENCE_PIXEL_ARCSEC, reason: 'As body.direction.' },
    check: 'checks/models.mts',
  },

  'sunlight.air': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'Light of the disc of the Sun at a height inside the air on a surface that faces its true place, over its light above the air.',
    unit: '1',
    spectral: true,
    includes: [
      'the column of refraction.elevation, which bends every ray, with dispersion',
      'extinction along the bent ray, also of rays that passed under the height',
      'the spreading of the light: the disc is seen flattened',
      'the part of the disc that is above the ground, seen along the ray',
    ],
    excludes: ['limb darkening', 'the difference of the Moon from the Sun in size', 'horizontal gradients of the air'],
    producer: 'src/physics/sunlight.ts sunlightTable, atmosphere.wgsl sunlight4',
    oracles: [
      {
        kind: 'reference',
        name: 'The equation of a ray, by Runge–Kutta in the smooth column (tools/references/sunlight.py)',
        snapshot: SUNLIGHT,
      },
      { kind: 'invariant', name: 'Air that does not dim keeps the light that crosses a vertical line' },
    ],
    error: { metric: 'largest absolute difference over 15 heights, 26 angles and 5 bands', unit: '1' },
    budget: {
      approximation: {
        value: 0.005,
        basis: 'allocated',
        note: 'Set before it was measured, for the table and its interpolation: half a per cent of the light above the air.',
      },
    },
    cases: {
      kept: {
        approximation: {
          value: 0.005,
          basis: 'allocated',
          note: 'The light through a vertical line over what its rays carry, the Sun 1° to 6° under the horizon.',
        },
      },
    },
    check: 'tests/sunlight.test.ts',
  },

  'light.direct': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'What the air leaves, per band, of the radiance seen at an apparent elevation, along the bent ray that comes from there; and of all the light of a small source seen there, which the air also spreads.',
    unit: '1',
    spectral: true,
    includes: [
      'the column of refraction.elevation, which bends the ray: the same ray gives the place of a source and its light',
      'the spreading of the light: a small source is seen flattened, and gives as much less light',
      'for the whole disc of the Sun or the Moon at the eye, the row of the table of sunlight.air that stands at the eye',
    ],
    excludes: [
      'dispersion in what is left along a ray: other bands meet the air on the ray of the reference band',
      'n² of the air at the eye in what is seen (1.0006)',
      'air between the eye and the landscape',
      "how the light lies on the Sun and the Moon, but for its middle, in the light of the whole disc: that of an even one is 2 % too much of the Sun's blue at 1°",
    ],
    producer: 'src/physics/refraction.ts rayMap, atmosphere.wgsl seenThrough, lightThrough and sourceBeam',
    oracles: [
      {
        kind: 'reference',
        name: 'The equation of a ray, by Runge–Kutta in the smooth column, each band with its own index (tools/references/sunlight.py)',
        snapshot: SUNLIGHT,
      },
      { kind: 'peer', name: 'Kasten & Young (1989), relative optical air mass of the ISO standard atmosphere' },
    ],
    error: {
      metric:
        'largest relative difference of what is left: along the ray, where more than 1e-4 is left (default); by the spreading (spread); of the whole disc for eyes up to 5 km, where more than 1e-3 is left (disc); air mass, 0° to 90° (airmass)',
      unit: '1',
    },
    // Every limit was set before anything was computed (2026-12-25).
    budget: {
      approximation: { value: 0.01, basis: 'allocated', note: 'The map, its interpolation and one ray for all bands.' },
    },
    cases: {
      spread: { approximation: { value: 0.005, basis: 'allocated', note: 'The slope of the refraction table.' } },
      disc: {
        approximation: { value: 0.02, basis: 'allocated', note: 'The table of sunlight, read between its angles.' },
      },
      airmass: {
        source: { value: 0.005, basis: 'allocated', note: 'A fit to another standard atmosphere.' },
        approximation: { value: 0.005, basis: 'allocated', note: 'As above.' },
      },
    },
    check: 'tests/direct.test.ts',
  },

  'sky.radiance': {
    version: 5,
    layer: 'atmosphere',
    meaning:
      'Spectral radiance arriving at the eye from a direction of the sky, per band; stored as photopic XYZ and scotopic V′ in cd/m² (the sky map).',
    unit: 'W m⁻² sr⁻¹ nm⁻¹',
    frame: 'ENU',
    spectral: true,
    includes: [
      'Rayleigh scattering (Bodhaine 1999)',
      'ozone absorption (Bremen, 233 K)',
      'boundary-layer, free-tropospheric (OPAC) and stratospheric aerosol',
      'single scattering of sunlight and moonlight, integrated along each line of sight, which the air bends (src/physics/sight.ts)',
      'all orders of multiple scattering with the phase functions kept (lut.wgsl: harmonics to degree 8, four orders and a geometric tail), and light between the sky and the ground',
      'a spherical atmosphere up to its derived optical top',
      'the light that enters the air, bent by it (sunlight.air)',
      'airglow in shells at 90 and 275 km',
    ],
    excludes: [
      'polarization',
      'clouds',
      'narrow molecular absorption lines',
      'refraction of light on its way from one scattering to the next',
    ],
    producer: 'src/physics/sight.ts, src/render/shaders/skytable.wgsl, skymap.wgsl, lut.wgsl, atmosphere.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'PythonicDISORT 1.6, multilayer scalar discrete ordinates, clear daylight only',
        snapshot: TRANSFER,
      },
    ],
    error: {
      metric: 'absolute relative radiance per band and direction, worst and p95 over the frozen daylight grid',
      unit: '1',
    },
    budget: {
      model: {
        value: 0.03,
        basis: 'measured',
        note: 'Observed maximum 2.17%, bias −0.62%. Single scattering alone is within 1.2% of an exact plane-parallel integral; the rest includes spherical against plane-parallel geometry. Isotropic higher orders (version 2) gave 44.4%.',
      },
    },
    cases: {
      p95: {
        model: {
          value: 0.02,
          basis: 'measured',
          note: 'Observed 1.29% over 2240 band samples. Twilight, which DISORT cannot model, was checked against a spherical Monte Carlo instead (spec/validation.md).',
        },
      },
    },
    check: 'checks/transfer.mts',
  },

  'sky.radiance.table': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'The sky map is the sky of its instant: mixed from skies kept for a few heights of the Sun, with the Moon in the colours of the Sun’s sky by a matrix, it has the radiance that the same steps along the same lines of sight give for the very height and the very spectrum of its sources.',
    unit: 'cd/m²',
    frame: 'ENU',
    spectral: true,
    includes: [
      'the cubic between the heights of the Sun (src/render/skyTable.ts) and between 33 azimuths',
      'half floats',
      'the light of the Moon, also in the Earth’s shadow, from skies lit by the Sun (src/physics/relight.ts)',
    ],
    excludes: ['the error of the light field and of the steps along a line of sight, which both have'],
    producer: 'src/render/skyTable.ts, sky.ts, src/render/shaders/skymap.wgsl',
    oracles: [{ kind: 'invariant', name: 'the radiance of each direction computed for itself (checks/sky-probe.ts)' }],
    error: {
      metric:
        'worst relative error of Y and of V′ over directions all around, day, twilight and moonlight; for the colour the distance in u′v′',
      unit: '1',
    },
    budget: {
      approximation: {
        value: 0.01,
        basis: 'measured',
        note: 'Observed 0.62 % at worst over 19 skies of 768 directions, from noon to a Sun at −28°, with a full, a young and an eclipsed Moon; the mean of a sky within 0.12 %.',
      },
    },
    cases: {
      colour: {
        approximation: {
          value: 0.002,
          basis: 'measured',
          note: 'Observed 0.0012 under the Moon and 0.0002 by the Sun alone. A step of 0.004 can just be seen side by side.',
        },
      },
    },
    check: 'checks/sky-table.mts',
  },

  'sky.brightness.zenith': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'Surface brightness of the moonless sky at the zenith, in V mag/arcsec², from the scene luminance through the approximate zero point 108000 cd/m².',
    unit: 'mag/arcsec²',
    includes: ['twilight scattering', 'airglow', 'zodiacal light', 'the Milky Way'],
    excludes: ['light pollution', 'the solar cycle in airglow'],
    producer: 'the scene (scene.xyzv)',
    oracles: [{ kind: 'measurement', name: 'Patat et al. (2006), Cerro Paranal, V, solar zenith 95°–105°' }],
    error: {
      metric:
        'rms against the fitted twilight curve (default); one twilight sample (twilight-worst); the dark sky (night)',
      unit: 'mag/arcsec²',
    },
    budget: {
      source: { value: 0.15, basis: 'allocated', note: "Scatter of Paranal's nights about the fitted curve." },
      model: {
        value: 0.15,
        basis: 'allocated',
        note: 'Photopic Y through a fixed V zero point; aerosol and ozone at their defaults.',
      },
    },
    cases: {
      'twilight-worst': {
        source: { value: 0.25, basis: 'allocated', note: 'One sample against the fitted curve.' },
        model: { value: 0.25, basis: 'allocated', note: 'As twilight-rms.' },
      },
      night: {
        source: { value: 0.3, basis: 'allocated', note: 'Airglow and zodiacal light vary from night to night.' },
        model: { value: 0.3, basis: 'allocated', note: 'As twilight-rms.' },
      },
    },
    check: 'checks/photometry.mts',
  },

  'sun.illuminance': {
    version: 2,
    layer: 'atmosphere',
    meaning: 'Illuminance of the direct solar beam at normal incidence at the eye, and its chromaticity.',
    unit: 'lx',
    spectral: true,
    includes: [
      'what the air leaves of the whole disc, by bent rays (light.direct)',
      'the part of it above the horizon',
    ],
    excludes: ['the circumsolar aureole', 'narrow molecular absorption lines'],
    producer: 'src/render/shaders/adapt.wgsl sourceIlluminance',
    oracles: [{ kind: 'reference', name: 'ASTM G173-03 AM1.5 direct + circumsolar × CIE 1931, 380–780 nm' }],
    error: { metric: 'relative illuminance; chromaticity x and y', unit: '1 (illuminance); xy (chromaticity)' },
    budget: {
      model: {
        value: 0.03,
        basis: 'allocated',
        note: "ASTM's direct beam includes a 2.5° circumsolar field and absorption lines; its AOD is converted from 500 nm total to the model's layers.",
      },
    },
    cases: { chromaticity: { model: { value: 0.004, basis: 'allocated', note: 'As above.' } } },
    check: 'checks/photometry.mts',
  },

  'moon.illuminance': {
    version: 2,
    layer: 'atmosphere',
    meaning:
      'Illuminance from the Moon and the sky at a clear moonlit night, on a horizontal plane and on a plane facing the Moon.',
    unit: 'lx',
    includes: [
      'the direct lunar beam (light.direct), from the middle of the light on the disc',
      'diffuse sky over the meter plane',
    ],
    excludes: ['terrain shading of the meter'],
    producer: 'src/render/shaders/adapt.wgsl and the sky map',
    oracles: [{ kind: 'measurement', name: 'Kyba, Mohar & Posch (2017), Lower Austria, 2016-11-14' }],
    error: { metric: 'difference from the measured illuminance', unit: 'lx' },
    budget: {
      source: {
        value: 0.03,
        basis: 'allocated',
        note: 'The paper reports clear air but no aerosol optical depth or site height.',
      },
      model: { value: 0.01, basis: 'allocated', note: 'Default aerosol and ozone.' },
    },
    check: 'checks/photometry.mts',
  },

  'scene.xyzv': {
    version: 10,
    layer: 'eye',
    meaning:
      'The HDR scene target: photopic CIE 1931 XYZ with Y in cd/m², and scotopic luminance V′ in scotopic cd/m², all multiplied by the exposure the scene was rendered with (adaptation[13]); rgba16float.',
    unit: 'cd/m² × exposure',
    frame: 'SCREEN',
    spectral: true,
    includes: [
      'pixel-integrated radial extinction of diffuse Galactic light before atmospheric transfer',
      'measured Hα excess near NGC 7000 before atmospheric transfer',
      'inverse observer aberration for fixed Galactic survey fields',
      'what the air leaves of the light from beyond it, along the bent ray of the pixel (light.direct)',
      'the sky, Sun, Milky Way and zodiacal light. The Moon occludes space and its XYZ radiance is stored separately in the mask',
      'the landscape of the observer’s kind of region (src/app/landscapes.ts) in front of them by its coverage, Lambertian, lit by the sky irradiance on a horizontal surface and by the Sun and Moon as the eye sees them',
    ],
    excludes: [
      'stars and planets (drawn as points, scaled by adaptation[0])',
      'glare, mesopic vision and tone mapping (display.wgsl)',
      'air between the eye and the landscape',
      'shadows of the landscape on itself and the slope of its surfaces',
      'the observer’s own horizon (a landscape is a likeness of the region)',
      'reflection of the sky in water',
    ],
    producer: 'src/render/shaders/scene.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'Daylight HDR pixels from independent DISORT spectra and CIE band integrals',
        snapshot: TRANSFER,
      },
      { kind: 'invariant', name: 'CPU CIE integration of GPU spectra through the projected image' },
    ],
    error: { metric: 'maximum relative XYZV error in clear sky pixels, p95, and projection alone', unit: '1' },
    budget: {
      approximation: {
        value: 0.02,
        basis: 'measured',
        note: 'Observed maximum 1.37% including the atmospheric model (sky.radiance).',
      },
    },
    cases: {
      p95: {
        approximation: { value: 0.015, basis: 'measured', note: 'Observed p95 1.07% across four daylight views.' },
      },
      projection: {
        approximation: {
          value: 0.002,
          basis: 'measured',
          note: 'Observed 0.18% including interpolation, the skies between those kept, faint background and half-float storage.',
        },
      },
    },
    check: 'checks/transfer.mts',
  },

  'eye.mes2': {
    version: 1,
    layer: 'eye',
    meaning: 'CIE MES2 coefficient m for a given pair of photopic and scotopic adaptation luminances.',
    unit: '1',
    includes: ['photopic luminances from 0.0001 to 100 cd/m²', 'S/P ratios from 0.5 to 3'],
    excludes: ['how the field was metered', 'temporal adaptation', 'colour appearance'],
    producer: 'src/render/shaders/adapt.wgsl mes2',
    oracles: [{ kind: 'reference', name: 'CIE 191:2010 fixed-point iteration in float64 with V′ = 683/1700' }],
    error: { metric: 'maximum absolute difference in m', unit: '1' },
    budget: {
      approximation: {
        value: 0.0001,
        basis: 'allocated',
        note: 'The GPU uses 0.402 and solves by float32 bisection. Below half a step of the three-decimal readout.',
      },
    },
    check: 'checks/models.mts',
  },

  'scene.discs': {
    version: 2,
    layer: 'eye',
    meaning:
      'Projected integral of XYZ over the Sun in the scene and the physical Moon in the mask, compared with direct normal illuminance.',
    unit: 'lx',
    includes: [
      '1 degree rectilinear field',
      'annular background subtraction',
      'per-channel peak check',
      'near the horizon (low), the disc as the air flattens it, against the light of the whole disc, which it spreads',
    ],
    excludes: ['differential refraction of the high discs', 'presentation magnification', 'horizon occlusion'],
    producer: 'src/render/shaders/scene.wgsl and adapt.wgsl',
    oracles: [{ kind: 'invariant', name: 'Disc radiance integrated with cos θ dΩ equals direct normal irradiance' }],
    error: { metric: 'maximum relative XYZ error for Sun and Moon', unit: '1' },
    budget: {
      approximation: {
        value: 0.002,
        basis: 'allocated',
        note: 'Half-float quantization and partial coverage on the limb of a resolved disc.',
      },
    },
    cases: {
      moon: {
        approximation: {
          value: 0.022,
          basis: 'measured',
          note: '1.99% residual including texture sampling and lunar shading normalization, Whipple and Lower Austria.',
        },
      },
      // Both set before they were computed. The flattening counted twice, or not at all, would be 11 % at 1°.
      low: {
        approximation: { value: 0.02, basis: 'allocated', note: 'The table of the whole disc (light.direct, disc).' },
      },
      'low moon': { approximation: { value: 0.042, basis: 'allocated', note: 'That of the Moon and of a low disc.' } },
    },
    check: 'checks/radiometry.mts',
  },

  'sky.dark.paranal': {
    version: 1,
    layer: 'atmosphere',
    meaning: 'Mean dark-time zenith V magnitude for a seasonally sampled subset of Paranal skies.',
    unit: 'mag/arcsec²',
    includes: ['airglow, Milky Way and zodiacal light', 'Galactic, lunar and ecliptic selection of Patat (2003)'],
    excludes: ['resolved stars', 'solar-cycle changes', 'reconstruction of individual historical exposures'],
    producer: 'src/render/shaders/scene.wgsl',
    oracles: [
      { kind: 'measurement', name: 'Patat (2003), Table of zenith-corrected dark-sky brightness, 296 V observations' },
    ],
    error: { metric: 'absolute difference in mean V against 21.61', unit: 'mag/arcsec²' },
    budget: {
      source: {
        value: 0.2,
        basis: 'derived',
        note: 'One observed RMS of the population, a plausibility comparison, not the standard error of its mean.',
      },
    },
    check: 'checks/radiometry.mts',
  },

  'sky.starlight': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'The light of all the stars of a part of the sky as it reaches the eye, each star in it once: as a point where it is drawn, else in the glow behind the points, whatever the field of view.',
    unit: 'S10(V)',
    frame: 'ENU',
    includes: [
      'every source of Gaia DR4, and the stars of HYG that Gaia lacks',
      'stars that the view does not draw, or the eye does not see',
      'extinction along the ray, by the colour of each star',
    ],
    excludes: [
      'starlight scattered by the dust of the Galaxy',
      'what lies in front of the glow: air, airglow and zodiacal light',
      'dark clouds finer than the map (scene.wgsl screens)',
      'scintillation, seeing and refraction',
    ],
    producer: 'src/render/shaders/scene.wgsl, points.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: "The sum over the survey's records and the pixels of the map in Float64, through the air of checks/direct-beam.ts",
      },
    ],
    error: {
      metric: 'relative difference of the mean over a cone of 5° about the zenith, weighted to its middle',
      unit: '1',
    },
    budget: {
      approximation: {
        value: 0.02,
        basis: 'allocated',
        note: 'Levels that are not drawn are spread over the width of 60 stars and kept in 8 bits, 1.2 % a step; one colour stands for each.',
      },
    },
    cases: {
      eye: {
        approximation: {
          value: 0.05,
          basis: 'allocated',
          note: 'What the eye misses is taken from its threshold under a dark sky and a law of star counts, not star by star.',
        },
      },
    },
    check: 'checks/starlight.mts',
  },

  'ground.lambert': {
    version: 2,
    layer: 'eye',
    spectral: true,
    meaning: 'White Lambertian ground returns the irradiance it receives over π.',
    unit: 'cd/m²',
    includes: ['the light of the night sky on the ground', 'sum of the three unit reflectance bases'],
    excludes: ['terrain texture, sunlight and moonlight'],
    producer: 'src/render/shaders/adapt.wgsl',
    oracles: [{ kind: 'invariant', name: 'Integral of cos θ over the upper hemisphere equals π' }],
    error: { metric: 'maximum relative XYZV error', unit: '1' },
    budget: {
      numeric: {
        value: 0.00001,
        basis: 'allocated',
        note: 'Float32 spectral sums.',
      },
    },
    check: 'checks/adaptation.mts',
  },

  'ground.skylight': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'The irradiance of a horizontal surface at the eye by the scattered light of the whole sky, which lights the landscape.',
    unit: 'lx',
    spectral: true,
    includes: ['all orders of scattering, from the light field of the place (lut.wgsl)', 'the night’s own light'],
    excludes: ['direct sunlight and moonlight', 'the slopes and shadows of the landscape'],
    producer: 'src/render/shaders/lut.wgsl, atmosphere.wgsl (eyeDiffuse), src/physics/sight.ts (nightSky)',
    oracles: [{ kind: 'invariant', name: 'The same integral over the sky map that is drawn (adapt.wgsl)' }],
    error: { metric: 'maximum relative X, Y, Z error over the daylight skies of sky.radiance', unit: '1' },
    budget: {
      approximation: {
        value: 0.03,
        basis: 'measured',
        note: 'Observed 1.83% at one of four skies. Two quadratures of one hemisphere: 256 directions of the light field, and 2048 texels, which are sparse around the Sun.',
      },
    },
    check: 'checks/transfer.mts',
  },

  'eye.adaptation': {
    version: 5,
    layer: 'eye',
    meaning:
      "What the eye is adapted to, from the light on its retina and its own last state: the photopic and scotopic luminance, the CIE MES2 coefficient m, the exposure and the CAT02 gains. To the naked eye the light is the sky hemisphere's. Magnified M times, 1/M² of that view stays on the retina and the field of view takes its place, as the optics of the eye scatter it and the retina pools it (Vangorp et al. 2015, model 7, with the optics and width of HDR-VDP-3), the eye on each place in proportion to the light there. The colour adapts at once (0.6), with a half-life of 67 ms (0.2) and of 19.6 s (0.2), after Rinner & Gegenfurtner (2000): at once from the surroundings as far as they are still seen, fast from the light of each place of a magnified view, slowly from where the gaze rests in it. The luminance adapted to is shown at 0.18 at 50 cd/m² and grows with its cube root above (CIECAM02).",
    unit: 'cd/m²',
    includes: [
      'diffuse hemisphere or previous eyepiece frame',
      'direct sources in illuminant colour',
      'log-luminance response and the memory of the colour gains',
    ],
    excludes: [
      'direct discs in the diffuse luminance mean',
      'colour contrast between a place in the eyepiece and the field around it',
      'an exposure per place',
      'the light of the Moon in the exposure',
      'the exit pupil of an instrument',
      'photopigment recovery',
      'individual human response',
    ],
    producer: 'src/render/shaders/adapt.wgsl, white.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'Analytic exponential step response and CIE 191:2010 fixed point on controlled fields',
      },
    ],
    error: {
      metric: 'maximum relative luminance, exposure or gain error, absolute chromaticity and m error',
      unit: '1',
    },
    budget: {
      approximation: {
        value: 0.0002,
        basis: 'allocated',
        note: 'Float32 reductions and 0.402 in place of 683/1700. Tests implementation, not a physiological time constant.',
      },
    },
    check: 'checks/adaptation.mts',
  },

  'sky.radiance.stability': {
    version: 1,
    layer: 'atmosphere',
    meaning:
      'The physical sky pass does not depend on the observer: the sky map (XYZV per direction) and the sky in the scene target are the same before and after a change confined to the eye and the display, for the same inputs on the same GPU.',
    unit: '1',
    frame: 'ENU',
    includes: [
      'sky map columns through the zenith, toward and away from the Sun',
      'the scene target at the zenith and the horizon',
    ],
    excludes: [
      'stars and planets (points)',
      'the displayed image',
      'other GPUs and drivers: the baseline records its adapter',
    ],
    producer: 'src/render/shaders/skymap.wgsl, scene.wgsl',
    oracles: [
      {
        kind: 'invariant',
        name: 'the same build before the change (checks/out/cycle-baseline.json, written by checks/cycle.mts --record)',
      },
    ],
    error: { metric: 'worst |Δ| / |baseline| over the X, Y, Z, V′ of every compared texel', unit: '1' },
    budget: {
      numeric: {
        value: 1e-6,
        basis: 'derived',
        note: 'Unchanged WGSL on one device gives identical bits; a few float32 ULP (2⁻²³ ≈ 1.2e-7 each) admit a compiler that reorders the same arithmetic.',
      },
    },
    check: 'checks/cycle.mts',
  },

  'eye.colour': {
    version: 5,
    layer: 'eye',
    meaning:
      "Displayed colour of a stimulus as the observer sees it: its chroma is kept by the cone-mediated response to the stimulus's own photopic luminance, or by cone-driven adaptation (MES2 m), whichever holds; chromatic adaptation (CAT02, the gains of eye.adaptation at that place) weakens with the same response to the light that the eye adapts to; what neither keeps goes to the display mapping's scotopic white. Chroma is Δu′v′ (CIE 1976) of the displayed XYZ from that white.",
    unit: 'Δu′v′',
    includes: [
      'stimulus luminance per pixel (sky, ground, stars and planets as drawn) and the adaptation state, kept separate',
      'the lunar disc through its own path',
      'calibration parameters of the display mapping, not fixed by this contract',
    ],
    excludes: [
      'the photochromatic interval of point sources',
      'rod-driven hue (Cao et al. 2008)',
      'photochemical dark adaptation',
    ],
    producer: 'src/render/shaders/display.wgsl present, eye.wgsl CAT02 gains, common.wgsl coneChroma',
    oracles: [
      {
        kind: 'invariant',
        name: 'photopic adaptation (m = 1) displays as before; a scotopic background is achromatic; a stimulus above the cone range keeps its chroma at night',
      },
      {
        kind: 'measurement',
        name: 'Shin, Yaguchi & Shioiri (2004), chroma against illuminance by hue (calibration, planned)',
      },
    ],
    error: {
      metric:
        'the smallest Δu′v′ difference that orders two stimuli (default); sRGB code values of a patch mean against the baseline (photopic); Δu′v′ of a background from the scotopic white (scotopic)',
      unit: 'code value (photopic); Δu′v′',
    },
    budget: {
      approximation: {
        value: 0.004,
        basis: 'derived',
        note: 'Above the 8-bit chromaticity resolution of a dark patch (0.003, as scotopic), so an ordering is not decided by quantization.',
      },
    },
    cases: {
      photopic: {
        approximation: {
          value: 0.25,
          basis: 'derived',
          note: 'Temporal dither of ±0.5 code value is independent per pixel and frame: the mean of 144 pixels moves by 0.024 code (1σ); 10σ.',
        },
      },
      scotopic: {
        model: {
          value: 0.002,
          basis: 'allocated',
          note: 'The cone response of a 2e-4 cd/m² background is small but not zero.',
        },
        approximation: {
          value: 0.003,
          basis: 'derived',
          note: 'One sRGB code value at codes 20–40, where the night sky is displayed, moves u′v′ by up to ~0.003.',
        },
      },
    },
    check: 'checks/cycle.mts',
  },

  'display.encoding': {
    version: 1,
    layer: 'display',
    meaning:
      'Linear display RGB from D65 XYZ through the sRGB or Display P3 matrix, then the sRGB transfer function; P3 only when the screen and the WebGPU canvas both report it.',
    unit: '1',
    includes: ['the D65 white', 'black at zero'],
    excludes: ['HDR output', 'display calibration beyond the colour space'],
    producer: 'src/render/display.ts, src/render/shaders/display.wgsl',
    oracles: [{ kind: 'reference', name: 'CSS Color 4 sample conversions' }],
    error: { metric: 'channel difference', unit: 'linear RGB' },
    budget: {
      source: { value: 5e-4, basis: 'derived', note: 'D65 white XYZ given to 5 digits (0.95047, 1, 1.08883).' },
    },
    cases: {
      primaries: {
        source: { value: 5e-5, basis: 'derived', note: 'CSS Color 4 prints the sRGB red in P3 to 5 digits.' },
      },
    },
    check: 'tests/display.test.ts',
  },

  'display.limb': {
    version: 1,
    layer: 'display',
    meaning:
      'Every displayed limb of the Sun and the Moon lies at α from the body centre, at every FOV, viewport shape and place in the image.',
    unit: 'px',
    frame: 'SCREEN',
    includes: ['the physical radii', "the Moon's displayed radius, separately"],
    excludes: ['glare, tone mapping'],
    producer: 'src/render/shaders/scene.wgsl sunDisc, moonDisc',
    oracles: [
      {
        kind: 'reference',
        name: 'analytic: α = asin(R/d) around the centre, rays rebuilt through src/render/projection.ts',
      },
    ],
    error: {
      metric:
        'the ½ crossing between pixel centres, worst (default) and mean (edge-mean); the limb implied by each partly covered pixel (ramp)',
      unit: 'centre pixel angles',
    },
    budget: {
      approximation: {
        value: SCREEN_POSITION_PX,
        basis: 'allocated',
        note: 'Linear interpolation across a one-pixel coverage ramp.',
      },
    },
    cases: {
      'edge-mean': { approximation: { value: 0.08, basis: 'allocated', note: 'Mean over all crossings.' } },
      ramp: {
        approximation: { value: 0.01, basis: 'allocated', note: 'Half-float coverage resolves 1/2048 of a pixel.' },
      },
    },
    check: 'checks/angular.mts',
  },

  'display.limb.fine': {
    version: 1,
    layer: 'display',
    meaning: 'display.limb ramp where one pixel is only an arcsecond or two.',
    unit: 'arcsec',
    frame: 'SCREEN',
    includes: ['as display.limb'],
    excludes: ['as display.limb'],
    producer: 'src/render/shaders/scene.wgsl',
    oracles: [{ kind: 'reference', name: 'as display.limb' }],
    error: { metric: 'the limb implied by each partly covered pixel', unit: 'arcsec' },
    budget: {
      approximation: { value: 0.05, basis: 'derived', note: 'float32 resolves a unit vector to ~1e-7 rad (0.02″).' },
    },
    check: 'checks/angular.mts',
  },

  'display.point.pixel': {
    version: 1,
    layer: 'display',
    meaning: 'Integral over one pixel of the normalized Moffat profile with β = 3 and specified FWHM.',
    unit: 'fraction of total flux',
    includes: ['FWHM from 1.6 to 16 pixels', 'subpixel offsets and both sides of the 3-pixel core boundary'],
    excludes: ['finite sprite taper', 'exposure', 'half-float blending'],
    producer: 'src/render/shaders/points.wgsl moffatPixel',
    oracles: [{ kind: 'reference', name: 'Composite Simpson integration of the continuous profile in float64' }],
    error: { metric: 'maximum absolute error per pixel', unit: '1' },
    budget: {
      approximation: {
        value: 1e-5,
        basis: 'allocated',
        note: 'Allowance for float32 in the core and truncation after the Laplacian term in the wings.',
      },
    },
    check: 'checks/models.mts',
  },

  'observation.linear': {
    version: 2,
    layer: 'photometry',
    spectral: true,
    meaning:
      'The same angular measure through ordered screens and a linear instrument, before perception, clipping or display encoding.',
    unit: 'spectral irradiance (W m⁻² nm⁻¹) or expected photon counts',
    includes: [
      'atomic and equal-area cell measures',
      'time-integrated flux',
      'finite aperture',
      'spectral response',
      'geometric optics',
      'distance orders screens only. Input flux already includes geometric dilution',
      'shift translates fixed-area elements at fixed flux. Lensing pulls back radiance or weights atomic images by absolute magnification',
    ],
    excludes: ['noise', 'source reconstruction', 'absolute calibration of synthetic witnesses'],
    producer: 'spec/observation.ts',
    oracles: [
      {
        kind: 'reference',
        name: 'Closed-form flux, photon energy, circular overlap, phase averages and lens Jacobian',
      },
      {
        kind: 'invariant',
        name: 'Additivity, retiling, path ordering, exposure partition and representation equivalence',
      },
    ],
    error: { metric: 'relative error of integrated flux or normalized L1 image error', unit: '1' },
    budget: {
      numeric: {
        value: 1e-10,
        basis: 'allocated',
        note: 'Float64 sums of up to 100,000 contributions, including small cell overlaps.',
      },
    },
    cases: {
      psf: {
        numeric: {
          value: 0.0005,
          basis: 'allocated',
          note: 'Moffat β=3 tail beyond 8 FWHM <0.023%, remainder for pixel quadrature and sub-resolution binning.',
        },
      },
      geometry: {
        numeric: {
          value: 0.005,
          basis: 'allocated',
          note: 'Midpoint coverage of curved boundaries in the finite disc and annulus fixtures.',
        },
      },
    },
    check: 'tests/observation.test.ts',
  },

  'observation.line.position': {
    version: 1,
    layer: 'astrometry',
    meaning: 'Apparent stellar directions mapped back to the corresponding Hα grid cell centres.',
    unit: 'arcsec',
    includes: ['observer velocity', 'ICRS to Galactic rotation', 'CEA pixel coordinates'],
    excludes: ['refraction', 'absolute astrometry of the input survey'],
    producer: 'src/render/shaders/scene.wgsl galacticDirection and fieldPixel',
    oracles: [
      { kind: 'reference', name: 'Astropy CEA pixel centres in ICRS', snapshot: 'tests/fixtures/line-wcs.json' },
    ],
    error: { metric: 'maximum tangent plane displacement at the seven anchors', unit: 'arcsec' },
    budget: {
      approximation: {
        value: 1,
        basis: 'allocated',
        note: 'Below 1/200 cell for float32 rotation, atan2 and omitted solar bending away from conjunction.',
      },
    },
    check: 'checks/assets.mts',
  },

  'observation.line': {
    version: 1,
    layer: 'photometry',
    spectral: true,
    meaning: 'Integrated Hα energy from a local equal-area grid of Rayleigh measurements.',
    unit: 'W m⁻²',
    includes: ['pixel-integrated triangular reconstruction', 'subpixel shifts', 'band width'],
    excludes: ['background estimation', 'absolute survey calibration', 'atmosphere', 'screen encoding'],
    producer: 'src/render/shaders/scene.wgsl fieldMean',
    oracles: [{ kind: 'reference', name: 'Sum of input photon intensities times the energy per photon' }],
    error: { metric: 'maximum absolute relative error across grids', unit: '1' },
    budget: {
      approximation: {
        value: 0.0001,
        basis: 'allocated',
        note: 'Float32 differences of tent integrals and pixel sums on a 64-cell field.',
      },
    },
    check: 'checks/assets.mts',
  },

  'observation.deficit': {
    version: 1,
    layer: 'photometry',
    spectral: true,
    meaning: 'Solid angle removed by a transmission screen against unit Galactic radiance in each band.',
    unit: 'sr',
    includes: ['centred local tangent plane', 'resolved and unresolved footprints', 'fractional pixel offsets'],
    excludes: ['Gaia background gradients', 'refraction', 'HDR quantization'],
    producer: 'src/render/shaders/scene.wgsl screenLoss',
    oracles: [{ kind: 'reference', name: 'Float64 radial integral of one minus transmission' }],
    error: { metric: 'maximum relative deficit error across bands and grids', unit: '1' },
    budget: {
      approximation: {
        value: 0.005,
        basis: 'allocated',
        note: 'Midpoint quadrature: at least 48 samples across the diameter including the outer extinction ramp, or 60 rings of exact area.',
      },
    },
    check: 'checks/assets.mts',
  },

  'observation.beam': {
    version: 2,
    layer: 'photometry',
    spectral: true,
    meaning:
      'Absolute direct XYZ and scotopic illuminance of a non-scintillating planet, integrated over its entire sprite after attenuation along the bent ray and spreading (light.direct).',
    unit: 'lx',
    includes: [
      'Jupiter and Venus in camera mode',
      'apparent centre ray',
      'points target with exposure and storage scale divided out',
    ],
    excludes: [
      'uncertainty in the input irradiance and atmospheric profile',
      'scattered light',
      'observer adaptation',
      'the flattening of a planet’s own image: its light is right, and its surface is dimmer by the spreading instead',
    ],
    producer: 'src/render/shaders/points.wgsl emit, surface.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'Absolute differential reference within the same atmospheric model. Every band by Snell’s law through float64 shells, Beer transmission and CIE integrals',
      },
    ],
    error: { metric: 'worst absolute relative difference over all channels and placements', unit: '1' },
    budget: {
      numeric: {
        value: 0.0002,
        basis: 'allocated',
        note: 'Straight steps through 6000 shells (checks/direct-beam.ts).',
      },
      approximation: {
        value: 0.0048,
        basis: 'allocated',
        note: '0.3% point flux budget plus 0.18% for the map of the rays, one ray for all bands and half precision.',
      },
    },
    check: 'checks/stars.mts',
  },

  'display.point.flux': {
    version: 3,
    layer: 'display',
    meaning:
      'A star or planet puts the same flux into the frame, Σ L·ΔΩ over its sprite, at every field of view and place against the pixel grid: zooming redistributes its light and never makes or loses any.',
    unit: '1',
    frame: 'SCREEN',
    includes: ['the points target as every reader sees it (its unit divided out)', 'half-float storage'],
    excludes: [
      'scintillation (one frozen frame time for all views)',
      'glare, tone mapping',
      'other sources inside the sprite',
    ],
    producer: 'src/render/shaders/points.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'the same source in the same frame time at the widest field of view and other sub-pixel places: its spread (max/min − 1)',
      },
    ],
    error: {
      metric:
        'spread of integrated Y over the fields and sub-pixel offsets (default); of chromaticity x and y (chromaticity)',
      unit: '1',
    },
    budget: {
      approximation: {
        value: 0.003,
        basis: 'allocated',
        note: 'Each pixel takes the area integral of the profile: exact for a point within 3 px of its centre and ∇²/24-corrected beyond (≤ 0.02 % over the offsets), a disc the integral of its surface against the same profile (display.surface.image); what is left is half-float rounding (~0.05 % measured).',
      },
    },
    cases: {
      chromaticity: {
        approximation: { value: 0.002, basis: 'allocated', note: 'Every channel scaled alike; half-float rounding.' },
      },
      starDisc: {
        approximation: {
          value: 0.01,
          basis: 'allocated',
          note: 'A star that opens into a disc with cells. The disc’s integral takes the mean of more than 32 cells per radius for zero, when that of a finite number strays from it by contrast / (√π · cells), 0.4 % rms at worst.',
        },
      },
    },
    check: 'checks/stars.mts',
  },

  'display.planet.image': {
    version: 1,
    layer: 'display',
    meaning:
      "The share of a mapped planet's light in each pixel: what its places reflect by their map, under the Sun of the moment and the measured law of reflection, with the rings of Saturn and the shadows between them and the globe, seen through the point profile.",
    unit: '1',
    frame: 'SCREEN',
    includes: ['phase, flattening, pose and rotation', 'the Great Red Spot at its longitude of the moment'],
    excludes: [
      'attenuation, differential refraction, glare and exposure',
      'whether the clouds are those of the moment: they are those of the day of the map',
      'shadows of moons',
    ],
    producer: 'src/render/shaders/mapped.wgsl',
    oracles: [
      {
        kind: 'reference',
        name: 'Float64 rays to the spheroid and the plane of the rings, the map read from its file, the pixel integral of the profile (checks/planet-map-model.ts)',
      },
    ],
    error: {
      metric:
        'Σ|share − reference| / Σ reference in Y (default) and in the worst of X, Y, Z, V′ (channels), |Σ share / Σ reference − 1| (flux)',
      unit: '1',
    },
    budget: {
      approximation: {
        value: 0.025,
        basis: 'allocated',
        note: 'Nineteen places of the map per pixel stand for the core of the profile. Measured 0.5 to 2.0 % over sixteen cases from 5 to 150 pixels of radius.',
      },
    },
    cases: {
      channels: { approximation: { value: 0.035, basis: 'allocated', note: 'Worst 3.0 %, Jupiter at 12 pixels.' } },
      flux: { approximation: { value: 0.01, basis: 'allocated', note: 'Worst 0.6 %.' } },
      thinRings: {
        approximation: {
          value: 0.03,
          basis: 'allocated',
          note: 'Saturn at 8 pixels with open rings. They show half a pixel beyond the pole, and one share stands for all that the globe hides of them under a place: 2.5 %.',
        },
      },
      thinRingsFlux: { approximation: { value: 0.02, basis: 'allocated', note: 'The same: 1.5 %.' } },
    },
    check: 'checks/planet-maps.mts',
  },
  'display.surface.image': {
    version: 1,
    layer: 'display',
    meaning:
      "The share of a body's light in each pixel: its illuminated or emitting spheroid, with the limb law and the spatial terms its model declares, seen through the point profile and averaged over the pixel. One operator at every radius, from far below a pixel to a disc larger than the view.",
    unit: '1',
    frame: 'SCREEN',
    includes: [
      'phase, flattening and pose',
      'the filtered effect of terms finer than the profile',
      'shares normalized by the integral over the whole disc',
    ],
    excludes: [
      'attenuation, projection and differential refraction over the disc',
      'glare, exposure and half-float storage',
      'the truth of a fixture as a model of a real planet',
    ],
    producer: 'src/render/shaders/surface.wgsl surfacePixel',
    oracles: [
      {
        kind: 'reference',
        name: 'Float64 integral of the surface over the profile and the pixel (checks/surface-oracle.ts), converged by refinement',
      },
    ],
    error: {
      metric:
        'Σ|share − reference| / Σ reference (default), |Σ share / Σ reference − 1| (flux), displacement of the photocentre in pixels (shift)',
      unit: '1, or px for shift',
    },
    budget: {
      approximation: {
        value: 0.005,
        basis: 'allocated',
        note: 'At most 61 evaluations of the light per pixel in float32, and twelve more under cells. The worst of the fixed cases is 0.46 %, a synthetic Jupiter.',
      },
    },
    cases: {
      flux: { approximation: { value: 0.0025, basis: 'allocated', note: 'Worst of the fixed cases 0.21 %.' } },
      shift: {
        approximation: {
          value: 0.025,
          basis: 'allocated',
          note: 'Pixels. Whole images only: the photocentre of a cut disc has no such meaning.',
        },
      },
      cells: {
        approximation: {
          value: 0.035,
          basis: 'allocated',
          note: 'Convective cells of 25 % rms contrast, summed over twelve points of the profile. Worst where a cell is some two profile widths across: 3.2 %. Below 0.7 % once it is past twenty.',
        },
      },
      cellsFlux: {
        approximation: {
          value: 0.01,
          basis: 'allocated',
          note: 'The same cells over the sampled pixels alone. Worst 0.92 %. The whole disc keeps its flux to the half percent of its integral.',
        },
      },
      cellsShift: {
        approximation: {
          value: 0.04,
          basis: 'allocated',
          note: 'Pixels, for the few wide cells of a supergiant. Worst 0.037.',
        },
      },
    },
    check: 'checks/field-oracle.mts',
  },
} as const satisfies Record<string, Observable>;

export type ObservableId = keyof typeof OBSERVABLES;

/** Frozen inputs: data the results depend on. Changing a byte needs `pnpm freeze` and shows in the review. */
export const INPUTS: Readonly<Record<string, string>> = {
  'tests/fixtures/line-wcs.json': 'Astropy CEA and astropy-healpix anchors from tools/check-line.py',
  'src/physics/line.json': 'Finkbeiner v1.1 Hα excess field near NGC 7000, Rayleighs',
  'tests/fixtures/moffat.json':
    'Moffat beta=3 closed-form corner differences in double precision, x, y, FWHM, pixel integral',
  'src/physics/lens.ts': 'Q2237+0305 lens parameters and image mapping',
  'src/physics/extinction.ts': 'Projected radial extinction fit and CCM89 optical calibration',
  'public/data/ephemeris/manifest.json':
    'JPL DE440s, NAIF generic kernels; each decade chunk carries its own SHA-256 here',
  'public/data/sky/hyg.json':
    'The stars of the survey that HYG v3.8 gives, HEALPix tiles by magnitude band, SHA-256 prefix per tile (tools/build-sky.mts)',
  'public/data/sky/gaia.json':
    'The stars of the survey that Gaia DR4 gives, G < 11.5, in tiles of their own (tools/build-sky.mts)',
  'tools/data/sky/star-ids.json':
    'HYG v3.8 names, designations and multiple systems by survey star id (tools/build-sky.mts)',
  'public/data/sky/star-numbers.bin': 'HYG v3.8 HIP, HD and HR numbers by survey star id',
  'tools/data/sky/constellations.json': 'd3-celestial spherical geometry',
  'tools/data/sky/deep-sky.json': 'Stellune deep-sky selection',
  'tools/data/sky/exoplanets.json':
    'NASA Exoplanet Archive hosts, their planets and periods, matched to survey stars (tools/build-atlas.mts)',
  'public/data/sky/catalog.bin':
    'the catalogues above as objects by id: names, designations, relations, systems, the search index (tools/build-catalog.mts)',
  'public/data/sky/atlas.bin':
    'the atlas layers in HEALPix buckets, figures and boundaries as segments (tools/build-catalog.mts)',
  'public/data/milkyway.avif':
    'the light and colour of the 1,998,085,310 sources of Gaia DR4 with G ≥ 11.5 as S10, summed star by star (tools/build-milkyway.mts)',
  'public/data/starlight-hyg.avif':
    'the light of the stars of hyg.json by level from V 6 on, as S10 (tools/build-milkyway.mts)',
  'public/data/starlight-gaia.avif': 'the same of the stars of gaia.json',
  'public/textures/moon.webp':
    'photopic reflectance of the lunar surface at 30°/0°/30° from the LROC WAC_EMP mosaic (tools/data/textures.md)',
  'src/physics/planetMapData.ts':
    'the maps of the planets: their files, laws of reflection, days and credits, generated by tools/build-planet-maps.mts',
  'tools/data/planet-sources.json': 'SHA-256 of the files that the maps of the planets are made of',
  'public/textures/mars.avif':
    'relative reflectance of Mars in X, Y, Z: MGS TES bolometric albedo with the colours of Hubble WFPC2',
  'public/textures/jupiter.avif': 'relative reflectance of Jupiter in X, Y, Z, Hubble OPAL, 11 December 2025',
  'public/textures/saturn.avif': 'relative reflectance of Saturn in X, Y, Z, Hubble OPAL, 14 September 2026',
  'public/textures/saturn-rings.bin':
    'optical depth of the rings of Saturn (Cassini UVIS) and their albedo × phase function (Hubble), by radius',
  'public/textures/uranus.avif': 'relative reflectance of Uranus in X, Y, Z by latitude, Hubble OPAL, 19 October 2026',
  'public/textures/neptune.avif': 'relative reflectance of Neptune in X, Y, Z, Hubble OPAL, 31 August 2026',
  'public/data/landscapes/rogland.avif':
    'Poly Haven Rogland Clear Night (CC0): albedo and coverage (tools/build-landscape.mts)',
  'public/data/landscapes/rogland.json': 'its geometry, horizon, north from the stars in the photograph, provenance',
  'public/data/landscapes/grandbarachois.avif':
    'Stellarium Grand-Barachois, P. Bédard (public domain): albedo by a white anchor, coverage',
  'public/data/landscapes/grandbarachois.json': 'its geometry, horizon, provenance',
  'public/data/landscapes/autumnhill.avif':
    'Poly Haven Autumn Hill View (CC0): albedo and coverage (tools/landscape/daylight.mts)',
  'public/data/landscapes/autumnhill.json': 'its geometry, horizon, north, provenance',
  'public/data/landscapes/spaichingen.avif':
    'Poly Haven Spaichingen Hill (CC0): albedo and coverage (tools/landscape/daylight.mts)',
  'public/data/landscapes/spaichingen.json': 'its geometry, horizon, north, provenance',
  'public/data/landscapes/pilgrim.avif':
    'Open HDRI Pilgrim Farmland October Sun (CC0): albedo and coverage (tools/landscape/daylight.mts)',
  'public/data/landscapes/pilgrim.json': 'its geometry, horizon, north, provenance',
  'public/data/landscapes/pisztyk.avif': 'Poly Haven Pisztyk (CC0): albedo and coverage (tools/landscape/daylight.mts)',
  'public/data/landscapes/pisztyk.json': 'its geometry, horizon, north, provenance',
  'public/data/landscapes/field.avif': 'flat ground, grass albedo',
  'public/data/landscapes/field.json': 'its geometry',
  'public/data/landscapes/snowfield.avif': 'flat ground, snow albedo',
  'public/data/landscapes/snowfield.json': 'its geometry',
  'tools/data/CIE_xyz_1931_2deg.csv': 'CIE 1931 2° observer, doi:10.25039/CIE.DS.xvudnb9b',
  'tools/data/CIE_sle_scotopic.csv': 'CIE 1951 scotopic V′(λ)',
  'src/physics/spectralData.ts': 'band tables generated by tools/build-spectral.mts',
  'src/physics/planetData.ts':
    'disc reflectances of the planets in 16 bands, generated by tools/build-planets.mts from Karkoschka (1998) and tools/data/planet-photometry.ts',
  [PLANET_PHOTOMETRY]:
    'Mallama, Krobusek & Pavlov (2017): table 7, geometric albedos in 12 passbands; tables A-2.2 and A-4.2, phase functions of Venus and Mars in UBVRI',
  [PLANET_COLOURS]: 'Colours of Venus and Mars over the phase, 1954–1965: Irvine et al. (1968), Young (1974)',
  [ECLIPSE_CANON]:
    'NASA GSFC eclipse plots of the Five Millennium Canon (Espenak & Meeus 2009): contacts in UT, ΔT, the Danjon rule; SHA-256 of each PDF',
  [ISS]:
    "NASA's ascending nodes and sightings of the space station, JPL Horizons -125544 and IERS finals2000A (tools/references/iss.mts)",
  [ISS_ORBIT]:
    'The trajectory of the space station published by NASA on 2026-12-29, its first days (tools/references/iss.mts)',
  [ISS_BURN]: 'The states around the burn of 2026-07-01 in the publication of 2026-06-24, as they are',
  [HORIZONS]:
    'JPL Horizons and IERS finals2000A as fetched (tools/references/horizons.mts). Predicted EOP change when refetched.',
  [TRANSFER]: 'Scalar discrete ordinates and independent US76 ray integration (tools/references/transfer.py)',
  [SUNLIGHT]:
    'Sunlight in the air at 45° north and the light that comes to the eye, by rays followed step by step (tools/references/sunlight.py)',
  [WHIPPLE]: 'NIST Table 1, visible lunar irradiance and ASTM G173 ETR at 3 nm resolution',
  [AIRLUSI]:
    'NIST air-LUSI 2022 disk reflectance and k=1 uncertainty, 25 nm band means of air_lusi_spectra.nc (doi:10.18434/mds2-3397)',
  [PARANAL]: 'Patat et al. (2011) Table B.1, mean Paranal extinction 392.5–677.5 nm',
  [STARS]: 'astropy/ERFA apparent places with IERS_Auto as run (tools/references/stars.py)',
};

/** Terms of an observable for one case: the case's terms replace the default's. */
export function budgetOf(id: ObservableId, subject?: string): Budget {
  const o: Observable = OBSERVABLES[id];
  const special = subject === undefined ? undefined : o.cases?.[subject];
  return { ...o.budget, ...special };
}

const sum = (b: Budget, keys: readonly (keyof Budget)[]) => keys.reduce((s, k) => s + (b[k]?.value ?? 0), 0);

/** ε_allowed against the oracle for one case (or the default). */
export function tolerance(id: ObservableId, subject?: string): number {
  const value = sum(budgetOf(id, subject), TERMS);
  if (!(value > 0)) throw new Error(`${id}: no budget${subject ? ` for ${subject}` : ''}`);
  return value;
}

/** Stellune's own error for one case: everything but the oracle's term. */
export const ownError = (id: ObservableId, subject?: string) => sum(budgetOf(id, subject), OWN_TERMS);
