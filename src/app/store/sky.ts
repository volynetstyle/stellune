import { derive } from '@volynets/reflex-store';
import { translate } from '../../data/localization/locale.ts';
import type { ObserverStore } from './observer.ts';
import type { PreferencesStore } from './preferences.ts';
import type { SceneState } from './sceneState.ts';
import type { TimeStore } from './time.ts';

function classifySky(altitude: number | undefined, visibility: number): string {
  if (altitude === undefined) return 'Preparing the sky';

  if (altitude > 0) {
    if (visibility < 0.01) return 'Total eclipse';
    if (visibility < 0.999) return 'Solar eclipse';
    return 'Daytime sky';
  }

  if (altitude > -6) return 'Civil twilight';
  if (altitude > -12) return 'Nautical twilight';
  if (altitude > -18) return 'Astronomical twilight';

  return 'Astronomical night';
}

export function createSkyModel(
  time: TimeStore,
  observer: ObserverStore,
  preferences: PreferencesStore,
  state: SceneState,
) {
  const bodies = derive(
    () => {
      const frame = state.snapshot;
      const items = frame?.bodies ?? [];

      let sun: (typeof items)[number] | undefined;
      let moon: (typeof items)[number] | undefined;

      for (const body of items) {
        if (body.id === 'Sun' && !sun) sun = body;
        if (body.id === 'Moon' && !moon) moon = body;
        if (sun && moon) break;
      }

      return {
        sun,
        moon,
        moonPhase: frame?.moonPhase ?? 'Moon phase',
        eclipseVisibility: frame?.eclipseVisibility ?? 1,
        siderealHours: frame?.siderealHours ?? 0,
      };
    },
    { name: 'Stellune.sky.bodies' },
  );

  // Depends on calendar inputs, never on renderer snapshots.
  const events = derive(
    () => {
      const calculate = state.eventCalculator;

      return {
        value: calculate
          ? calculate(new Date(`${time.eventDay}T12:00:00Z`), observer.current)
          : null,
      };
    },
    { name: 'Stellune.sky.events' },
  );

  // High-frequency inputs, low-frequency semantic output.
  const condition = derive(
    () => ({
      value: classifySky(bodies.sun?.altitude, bodies.eclipseVisibility),
    }),
    { name: 'Stellune.sky.condition' },
  );

  // Locale changes and sky-category transitions.
  const light = derive(
    () => ({
      value: translate(preferences.locale, condition.value),
    }),
    { name: 'Stellune.sky.light' },
  );

  return Object.freeze({
    get snapshot() {
      return state.snapshot;
    },
    get date() {
      return time.currentDate;
    },

    get sun() {
      return bodies.sun;
    },
    get moon() {
      return bodies.moon;
    },
    get moonPhase() {
      return bodies.moonPhase;
    },
    get eclipseVisibility() {
      return bodies.eclipseVisibility;
    },
    get siderealHours() {
      return bodies.siderealHours;
    },

    get events() {
      return events.value;
    },
    get lightState() {
      return light.value;
    },

    dispose() {
      light[Symbol.dispose]();
      condition[Symbol.dispose]();
      events[Symbol.dispose]();
      bodies[Symbol.dispose]();
    },
  });
}

export type SkyModel = ReturnType<typeof createSkyModel>;
