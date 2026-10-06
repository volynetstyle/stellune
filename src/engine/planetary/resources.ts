import type { RasterField } from './types.ts';
import { validateField } from './fields.ts';

let manifest: Promise<Record<string, string>> | undefined;
/** Dataset URLs are resource metadata, never material or colour semantics. */
export async function loadPlanetFields(body: string, signal?: AbortSignal): Promise<RasterField[]> {
  manifest ??= fetch('/planetary/resources.json').then(async (response) => {
    if (!response.ok) return {};
    return (await response.json()) as Record<string, string>;
  });
  const url = (await manifest)[body];
  if (!url) return [];
  const response = await fetch(url, signal ? { signal } : {});
  if (!response.ok) throw new Error(`Cannot load physical fields for ${body}: ${response.status}.`);
  const fields = (await response.json()) as RasterField[];
  return fields.map(validateField);
}
