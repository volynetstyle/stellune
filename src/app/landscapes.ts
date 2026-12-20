// Which landscape stands around the observer: one per kind of region, chosen by latitude and longitude
// (public/data/landscapes, built by tools/build-landscape.mts). It is a likeness of the region's ground, not the
// observer's own horizon.
//
// Landscapes are replaceable, so they add no licence obligations: CC0, public domain or Stellune's own (public/data/licenses.json).
// A region without one stands on flat ground of its kind. The others are chosen by name, in the panel or by ?land=.
/** Those that stand for a region. */
export const REGIONAL = ['rogland', 'grandbarachois', 'field', 'snowfield'] as const;
export const LANDSCAPES = [
  ...REGIONAL,
  'ludwikowice',
  'autumnhill',
  'spaichingen',
  'rollinghills',
  'ticknock',
  'pilgrim',
  'pisztyk',
] as const;
export type LandscapeId = (typeof LANDSCAPES)[number];

export const LANDSCAPE_NAMES: Record<LandscapeId, string> = {
  rogland: 'Namaqualand desert',
  grandbarachois: 'Grand-Barachois, New Brunswick',
  field: 'Flat field',
  snowfield: 'Flat snow',
  ludwikowice: 'Ludwikowice farmland, Poland',
  autumnhill: 'Autumn hill, Poland',
  spaichingen: 'Spaichingen hill, Germany',
  rollinghills: 'Rolling hills, South Africa',
  ticknock: 'Ticknock, Ireland',
  pilgrim: 'Pilgrim farmland, Poland',
  pisztyk: 'Pisztyk in snow, Poland',
};

type Box = readonly [south: number, north: number, west: number, east: number];
const inside = (lat: number, lon: number, [s, n, w, e]: Box) => lat >= s && lat <= n && lon >= w && lon <= e;

/** Deserts and dry steppes, by latitude and longitude (degrees, east positive). */
const DRY: Box[] = [
  [15, 35, -18, 60], // Sahara, Arabia, the Canary Islands
  [25, 40, 60, 75], // Iran, Afghanistan, Thar
  [35, 50, 50, 110], // Central Asia, Taklamakan, Gobi
  [24, 40, -121, -100], // the North American southwest
  [-35, -15, 11, 26], // Namib, Karoo, Kalahari
  [-35, -15, -75, -64], // Atacama and the dry Andes
  [-32, -18, 115, 146], // inland Australia
];

/** The kind of region at a place, and the landscape that stands for it. */
export function landscapeFor(latitude: number, longitude: number): (typeof REGIONAL)[number] {
  if (latitude >= 66.5 || latitude <= -60) return 'snowfield'; // the Arctic and Antarctica
  if (DRY.some((box) => inside(latitude, longitude, box))) return 'rogland';
  // Temperate land: the cool-temperate belts of both hemispheres, and North America from the Gulf of Mexico north.
  if (Math.abs(latitude) >= 35 || inside(latitude, longitude, [24, 66.5, -170, -50])) return 'grandbarachois';
  return 'field'; // the tropics and subtropics
}

/** A landscape named in a link (?land=), or none. */
export function landscapeNamed(name: string | null | undefined): LandscapeId | undefined {
  return LANDSCAPES.find((id) => id === name?.trim().toLowerCase());
}
