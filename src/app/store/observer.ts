import { createStore, leaf } from '@volynets/reflex-store';
import { LOCATIONS, type ObserverLocation } from '../../runtime/controls.ts';
import { translate, type Locale } from '../../data/localization/locale.ts';
import type { ObserverCommands } from './commands.ts';
export function createObserverStore(
  initialLocation: ObserverLocation,
  readLocale: () => Locale = () => 'en',
  commands: Partial<ObserverCommands> = {},
) {
  const store = createStore(
    {
      current: leaf<ObserverLocation>(initialLocation),
      latitude: String(initialLocation.latitude),
      longitude: String(initialLocation.longitude),
      elevation: String(initialLocation.elevation),
      validationMessage: '',

      get validation() {
        return translate(readLocale(), this.validationMessage);
      },
      setLatitude(value: string) {
        this.latitude = value;
      },
      setLongitude(value: string) {
        this.longitude = value;
      },
      setElevation(value: string) {
        this.elevation = value;
      },

      change(location: ObserverLocation) {
        const known = LOCATIONS.find(
          (candidate) =>
            candidate.latitude === location.latitude &&
            candidate.longitude === location.longitude &&
            candidate.elevation === location.elevation,
        );
        const current = known ? { ...location, name: known.name } : location;
        this.current = leaf(current);
        this.latitude = String(current.latitude);
        this.longitude = String(current.longitude);
        this.elevation = String(current.elevation);
        this.validationMessage = '';
        commands.setLocation?.(current);
      },
      applyCustom() {
        const inputs = [this.latitude, this.longitude, this.elevation];
        const lat = Number(this.latitude);
        const lon = Number(this.longitude);
        const height = Number(this.elevation);
        if (
          inputs.some((value) => value.trim() === '') ||
          ![lat, lon, height].every(Number.isFinite) ||
          Math.abs(lat) > 90 ||
          Math.abs(lon) > 180 ||
          height < -500 ||
          height > 10000
        ) {
          this.validationMessage =
            'Latitude: −90…90°, longitude: −180…180°, elevation: −500…10,000 m.';
          return;
        }
        this.change({
          name: 'My observatory',
          latitude: lat,
          longitude: lon,
          elevation: height,
        });
      },
    },
    { name: 'Stellune.observer' },
  );
  return store;
}
export type ObserverStore = ReturnType<typeof createObserverStore>;
export { LOCATIONS };
