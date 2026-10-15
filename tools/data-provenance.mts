import { readFile, writeFile } from 'node:fs/promises';
import { projectPath, sha256 } from './lib/project.ts';

const registryPath = projectPath('src/data/provenance/registry.json');
const registry = JSON.parse(await readFile(registryPath, 'utf8')) as {
  schema: string;
  datasets: { id: string; path: string; sha256: string }[];
};
if (registry.schema !== 'stellune.dataset-provenance/v1')
  throw new Error('Unknown provenance schema.');
const updating = process.argv.includes('--update');
const ids = new Set<string>();
let failed = false;
for (const dataset of registry.datasets) {
  if (ids.has(dataset.id)) throw new Error(`Duplicate dataset id: ${dataset.id}`);
  ids.add(dataset.id);
  if (
    !/^(src\/data|public\/planetary\/kernels)\/[\w./-]+$/.test(dataset.path) ||
    dataset.path.split('/').includes('..')
  )
    throw new Error(`Unexpected dataset path: ${dataset.path}`);
  const actual = sha256(await readFile(projectPath(dataset.path)));
  if (updating) dataset.sha256 = actual;
  else if (actual !== dataset.sha256) {
    console.error(
      `Dataset changed: ${dataset.path}. Review its provenance, then run pnpm data:provenance --update.`,
    );
    failed = true;
  }
}
if (updating) await writeFile(registryPath, JSON.stringify(registry, null, 2) + '\n');
console.log(
  `Provenance: ${registry.datasets.length} dataset checksums ${updating ? 'updated' : 'checked'}.`,
);
if (failed) process.exitCode = 1;
