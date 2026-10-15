import type { SkyPreset } from '../../src/app/lab.ts';
import { LOCATIONS } from '../../src/science/astronomy/observers.ts';

export interface SkyCase {
  id: string;
  title: string;
  preset: SkyPreset;
  sunAltitude: [number, number];
  moonAboveHorizon?: boolean;
  followMoon?: boolean;
}

const kyiv = LOCATIONS[0]!;
const layers = {
  atmosphere: true,
  landscape: true,
  labels: false,
  constellations: false,
  milkyWay: false,
  grid: false,
};
const sky = (date: string, azimuth: number, altitude = 15, fov = 90): SkyPreset => ({
  date,
  location: kyiv,
  view: { azimuth, altitude, fov },
  layers,
});

export const skyCases: SkyCase[] = [
  {
    id: 'sunset-before',
    title: 'Before sunset',
    preset: sky('2026-10-24T14:30:00Z', 249),
    sunAltitude: [1, 3],
  },
  {
    id: 'sunset-horizon',
    title: 'Sun on the horizon',
    preset: sky('2026-10-24T14:50:00Z', 252),
    sunAltitude: [-1, 0],
  },
  {
    id: 'sunset-after',
    title: 'After sunset: civil twilight',
    preset: sky('2026-10-24T15:10:00Z', 256),
    sunAltitude: [-5, -2],
  },
  {
    id: 'sunset-opposite',
    title: 'Twilight opposite the Sun',
    preset: sky('2026-10-24T15:10:00Z', 76),
    sunAltitude: [-5, -2],
  },
  {
    id: 'dawn-before',
    title: 'Dawn twilight',
    preset: sky('2026-10-24T04:20:00Z', 105),
    sunAltitude: [-4, -1],
  },
  {
    id: 'sunrise',
    title: 'Sunrise',
    preset: sky('2026-10-24T04:40:00Z', 109),
    sunAltitude: [0, 2],
  },
  {
    id: 'day',
    title: 'Daytime sky and horizon',
    preset: sky('2026-06-21T10:00:00Z', 180, 25, 100),
    sunAltitude: [60, 65],
  },
  {
    id: 'moon-day',
    title: 'Moon by day',
    preset: sky('2026-10-29T08:00:00Z', 302.8825, 8.2754, 4),
    sunAltitude: [20, 25],
    moonAboveHorizon: true,
  },
  {
    id: 'moon-night',
    title: 'Moon by night',
    preset: sky('2026-10-24T20:00:00Z', 180, 40, 2),
    sunAltitude: [-90, -18],
    moonAboveHorizon: true,
    followMoon: true,
  },
  {
    id: 'moon-dawn-crescent',
    title: 'Waning crescent and earthshine at dawn',
    preset: sky('2026-10-08T03:40:00Z', 100, 20, 3),
    sunAltitude: [-5, -4],
    moonAboveHorizon: true,
    followMoon: true,
  },
  {
    id: 'moon-sunset-crescent',
    title: 'Waxing crescent at the sunset horizon',
    preset: sky('2026-10-13T15:30:00Z', 250, 1, 3),
    sunAltitude: [-4, -3],
    moonAboveHorizon: true,
    followMoon: true,
  },
  {
    id: 'moon-low-night',
    title: 'Atmospheric reddening and compression at moonrise',
    preset: sky('2026-10-08T01:30:00Z', 90, 1, 2),
    sunAltitude: [-30, -20],
    moonAboveHorizon: true,
    followMoon: true,
  },
  {
    id: 'night',
    title: 'Night sky',
    preset: { ...sky('2026-10-24T20:00:00Z', 180, 35, 90), layers: { ...layers, milkyWay: true } },
    sunAltitude: [-90, -18],
  },
];
