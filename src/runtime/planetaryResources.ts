import { loadPlanetFields, loadPlanetAppearance } from '../infrastructure/resources/planetary.ts';
import { attachField } from '../science/planetary/fieldData.ts';
import type { PlanetAsset, RasterField } from '../science/planetary/types.ts';
import { copyData } from '../core/records/copy.ts';

/** Owns scientific resource application; render objects only upload the accepted asset. */
export function createPlanetaryResources(
  acceptAsset: (asset: PlanetAsset) => void,
  loaders = { loadPlanetFields, loadPlanetAppearance },
) {
  const bases = new Map<string, PlanetAsset>();
  const fields = new Map<string, RasterField[]>();
  let disposed = false;
  function apply(base: PlanetAsset): PlanetAsset {
    return (fields.get(base.id) ?? [])
      .filter((field) => !(field.semantic === 'height' && base.shape.height))
      .reduce(attachField, base);
  }
  return {
    loadPlanetAppearance: loaders.loadPlanetAppearance,
    async loadPlanetAsset(
      asset: PlanetAsset,
      signal: AbortSignal,
    ): Promise<PlanetAsset | undefined> {
      const loaded = await loaders.loadPlanetFields(asset.id, signal);
      if (disposed || signal.aborted || loaded.length === 0) return undefined;
      fields.set(asset.id, loaded);
      const next = apply(bases.get(asset.id) ?? asset);
      acceptAsset(next);
      return next;
    },
    setAsset(asset: PlanetAsset) {
      if (disposed) throw new Error('Planetary resource runtime has been disposed.');
      const owned = copyData(asset);
      acceptAsset(apply(owned));
      bases.set(asset.id, owned);
    },
    dispose() {
      disposed = true;
      bases.clear();
      fields.clear();
    },
  };
}
