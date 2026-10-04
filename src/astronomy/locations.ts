export interface ObserverLocation {
  name: string;
  latitude: number;
  longitude: number;
  elevation: number;
}

export const LOCATIONS: ObserverLocation[] = [
  { name: "Київ", latitude: 50.4501, longitude: 30.5234, elevation: 179 },
  { name: "Львів", latitude: 49.8397, longitude: 24.0297, elevation: 296 },
  { name: "Гринвич", latitude: 51.4769, longitude: 0, elevation: 46 },
  { name: "Тейде", latitude: 28.3006, longitude: -16.5106, elevation: 2390 },
  { name: "Атакама", latitude: -24.6272, longitude: -70.4042, elevation: 2635 },
  { name: "Сидней", latitude: -33.8688, longitude: 151.2093, elevation: 58 },
];
