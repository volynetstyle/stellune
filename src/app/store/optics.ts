import { createStore } from '@volynets/reflex-store';
import type { OpticsCommands } from './commands';

export type OpticsMode = 'eye' | 'camera' | 'telescope';

export function createOpticsStore(commands: Partial<OpticsCommands> = {}) {
  const store = createStore(
    {
      mode: 'eye' as OpticsMode,
      exposure: 0,
      limitingMagnitude: 6.5,
      setOptics(value: OpticsMode) {
        this.mode = value;
        commands.setOptics?.(value);
      },
      setExposure(value: number) {
        this.exposure = value;
        commands.setExposure?.(value);
      },
      setLimitingMagnitude(value: number) {
        this.limitingMagnitude = value;
        commands.setLimitingMagnitude?.(value);
      },
    },
    { name: 'Stellune.optics' },
  );
  return store;
}
export type OpticsStore = ReturnType<typeof createOpticsStore>;
