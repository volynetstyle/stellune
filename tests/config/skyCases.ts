import type { SkyPreset } from "../../src/app/lab";
import { LOCATIONS } from "../../src/astronomy/locations";

export interface SkyCase {
  id: string;
  title: string;
  preset: SkyPreset;
  sunAltitude: [number, number];
  moonAboveHorizon?: boolean;
}

const kyiv = LOCATIONS[0]!;
const layers = { atmosphere: true, landscape: true, labels: false, constellations: false, milkyWay: false, grid: false };
const sky = (date: string, azimuth: number, altitude = 15, fov = 90): SkyPreset => ({
  date, location: kyiv, view: { azimuth, altitude, fov }, layers,
});

export const skyCases: SkyCase[] = [
  { id: "sunset-before", title: "Перед закатом", preset: sky("2026-10-24T14:30:00Z", 249), sunAltitude: [1, 3] },
  { id: "sunset-horizon", title: "Солнце на горизонте", preset: sky("2026-10-24T14:50:00Z", 252), sunAltitude: [-1, 0] },
  { id: "sunset-after", title: "После заката: гражданские сумерки", preset: sky("2026-10-24T15:10:00Z", 256), sunAltitude: [-5, -2] },
  { id: "sunset-opposite", title: "Сумерки в противоположной Солнцу стороне", preset: sky("2026-10-24T15:10:00Z", 76), sunAltitude: [-5, -2] },
  { id: "dawn-before", title: "Предрассветные сумерки", preset: sky("2026-10-24T04:20:00Z", 105), sunAltitude: [-4, -1] },
  { id: "sunrise", title: "Восход", preset: sky("2026-10-24T04:40:00Z", 109), sunAltitude: [0, 2] },
  { id: "day", title: "Дневное небо и горизонт", preset: sky("2026-06-21T10:00:00Z", 180, 25, 100), sunAltitude: [60, 65] },
  { id: "moon-day", title: "Луна днём", preset: sky("2026-10-29T08:00:00Z", 302.8825, 8.2754, 4), sunAltitude: [20, 25], moonAboveHorizon: true },
  { id: "moon-night", title: "Луна ночью", preset: sky("2026-10-24T20:00:00Z", 180, 40, 2), sunAltitude: [-90, -18], moonAboveHorizon: true },
  { id: "night", title: "Ночное звёздное небо", preset: { ...sky("2026-10-24T20:00:00Z", 180, 35, 90), layers: { ...layers, milkyWay: true } }, sunAltitude: [-90, -18] },
];
