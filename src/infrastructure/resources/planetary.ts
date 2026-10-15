import type { RasterField } from '../../science/planetary/types.ts';
import { validateField } from '../../science/planetary/fields.ts';
import { createResourceQueue } from './queue.ts';

const queue = createResourceQueue(2);
export interface AppearanceLevel {
  level: number;
  width: number;
  url: string;
  meanLuminance: number;
}
interface AppearanceManifestEntry {
  levels: AppearanceLevel[];
}
let appearances: Promise<Record<string, AppearanceManifestEntry>> | undefined;
/** RGB maps are visual references applied only at display composition, never physical reflectance. */
export async function loadPlanetAppearance(body: string, level: number, signal: AbortSignal) {
  appearances ??= fetch('/planetary/appearances.json')
    .then(async (response) => {
      if (!response.ok)
        throw new Error(`Cannot load planetary appearance manifest: ${response.status}`);
      return (await response.json()) as Record<string, AppearanceManifestEntry>;
    })
    .catch((error) => {
      appearances = undefined;
      throw error;
    });
  const entry = (await appearances)[body]?.levels.find((value) => value.level === level);
  signal.throwIfAborted();
  if (!entry) return undefined;
  return queue.run(async () => {
    const response = await fetch(entry.url, { signal });
    if (!response.ok) throw new Error(`Cannot load ${body} texture: ${response.status}`);
    const bitmap = await createImageBitmap(await response.blob());
    if (signal.aborted) {
      bitmap.close();
      signal.throwIfAborted();
    }
    return { ...entry, bitmap };
  }, signal);
}

let manifest: Promise<Record<string, string>> | undefined;
/** Dataset URLs are resource metadata, never material or colour semantics. */
export async function loadPlanetFields(body: string, signal?: AbortSignal): Promise<RasterField[]> {
  manifest ??= fetch('/planetary/resources.json')
    .then(async (response) => {
      if (!response.ok) return {};
      return (await response.json()) as Record<string, string>;
    })
    .catch((error) => {
      manifest = undefined;
      throw error;
    });
  const url = (await manifest)[body];
  if (!url) return [];
  const requestSignal = signal ?? new AbortController().signal;
  requestSignal.throwIfAborted();
  return queue.run(async () => {
    const response = await fetch(url, { signal: requestSignal });
    if (!response.ok)
      throw new Error(`Cannot load physical fields for ${body}: ${response.status}.`);
    const fields = (await response.json()) as RasterField[];
    requestSignal.throwIfAborted();
    return fields.map(validateField);
  }, requestSignal);
}
