import { createStore, leaf } from '@volynets/reflex-store';
import type { SceneLayers } from '../../createStellariumScene';
import type { LayersCommands } from './commands';
const DEFAULT_LAYERS: SceneLayers = {
  atmosphere: true,
  constellations: true,
  grid: false,
  landscape: true,
  labels: true,
  milkyWay: true,
};

export const LAYERS: { key: keyof SceneLayers; name: string; hint: string }[] = [
  {
    key: 'atmosphere',
    name: 'Atmosphere',
    hint: 'Twilight and light absorption',
  },
  {
    key: 'constellations',
    name: 'Constellations',
    hint: 'Constellation lines',
  },
  { key: 'grid', name: 'Coordinate grid', hint: 'Azimuth and altitude' },
  { key: 'landscape', name: 'Landscape', hint: 'Observer’s horizon' },
  { key: 'labels', name: 'Object labels', hint: 'Stars and planets' },
  { key: 'milkyWay', name: 'Milky Way', hint: 'Diffuse galactic background' },
];

export function createLayersStore(commands: Partial<LayersCommands> = {}) {
  const store = createStore(
    {
      visible: leaf<SceneLayers>({ ...DEFAULT_LAYERS }),
      changeLayer(key: keyof SceneLayers, enabled: boolean) {
        const previous = this.visible;
        this.visible = leaf({ ...previous, [key]: enabled });
        commands.setLayers?.({ [key]: enabled });
      },
    },
    { name: 'Stellune.layers' },
  );
  return store;
}
export type LayersStore = ReturnType<typeof createLayersStore>;
