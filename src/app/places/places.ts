// The places in the list, with their time zones. `Europe/Kiev` is the spelling that every browser knows.
import type { Site } from '../../astro/earth.ts';

export const PLACES: (Site & { name: string; zone: string })[] = [
  { name: 'Kyiv', latitude: 50.4501, longitude: 30.5234, height: 179, zone: 'Europe/Kiev' },
  { name: 'Lviv', latitude: 49.8397, longitude: 24.0297, height: 296, zone: 'Europe/Kiev' },
  { name: 'Greenwich', latitude: 51.4769, longitude: 0, height: 46, zone: 'Europe/London' },
  { name: 'Teide', latitude: 28.3006, longitude: -16.5106, height: 2390, zone: 'Atlantic/Canary' },
  { name: 'Atacama', latitude: -24.6272, longitude: -70.4042, height: 2635, zone: 'America/Santiago' },
  { name: 'Sydney', latitude: -33.8688, longitude: 151.2093, height: 58, zone: 'Australia/Sydney' },
  { name: 'Tromsø', latitude: 69.6492, longitude: 18.9553, height: 10, zone: 'Europe/Oslo' },
  { name: 'Quito', latitude: -0.1807, longitude: -78.4678, height: 2850, zone: 'America/Guayaquil' },
];

/** The one of them at a site, if any. */
export const placeAt = (at: Site) => PLACES.find((p) => p.latitude === at.latitude && p.longitude === at.longitude);
