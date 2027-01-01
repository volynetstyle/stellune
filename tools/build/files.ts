import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

/** The files under a folder, by their paths from it. */
export async function filesIn(dir: string) {
  return (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}
