import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
export const projectPath = (...parts: string[]) => resolve(projectRoot, ...parts);

/** Create the destination directory and write relative to the project, regardless of cwd. */
export async function writeProjectFile(
  relativePath: string,
  contents: Parameters<typeof writeFile>[1],
) {
  const output = projectPath(relativePath);
  await writeFileEnsured(output, contents);
}

/** Write an explicit destination, creating its parent directory. */
export async function writeFileEnsured(output: string, contents: Parameters<typeof writeFile>[1]) {
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, contents);
}

export const sha256 = (bytes: Parameters<ReturnType<typeof createHash>['update']>[0]) =>
  createHash('sha256').update(bytes).digest('hex');
