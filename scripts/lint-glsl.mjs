import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

const root = fileURLToPath(new URL('../', import.meta.url));
const shaderRoot = join(root, 'src');
let count = 0;
let failed = false;
for (const entry of await readdir(shaderRoot, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !/\.(glsl|vert|frag)$/.test(entry.name)) continue;
  const filepath = join(entry.parentPath, entry.name);
  try {
    // The GLSL parser also handles standalone libraries and Three.js #include directives.
    await format(await readFile(filepath, 'utf8'), {
      ...(await resolveConfig(filepath)),
      filepath,
    });
    count++;
  } catch (error) {
    console.error(`${relative(root, filepath)}: ${error.message}`);
    failed = true;
  }
}
if (count === 0 && !failed) {
  console.error('No GLSL files found.');
  failed = true;
}
console.log(`GLSL syntax: ${count} files passed.`);
if (failed) process.exitCode = 1;
