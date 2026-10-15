import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  buildDependencyGraph,
  architectureViolations,
  dependencyCycles,
  type DependencyGraph,
} from '../tools/architecture/dependencies.ts';
import { projectRoot } from '../tools/lib/project.ts';

test('all production imports obey module boundaries, including type dependencies', () => {
  assert.deepEqual(architectureViolations(buildDependencyGraph(projectRoot)), []);
});

test('dependency policy rejects rendering leaks, private UI access and cycles made only of types', () => {
  const graph: DependencyGraph = {
    files: ['src/science/a.ts', 'src/science/b.ts', 'src/rendering/a.ts', 'src/app/a.ts'],
    unresolved: [],
    dependencies: [
      { from: 'src/science/a.ts', to: 'src/rendering/a.ts', typeOnly: true, external: false },
      { from: 'src/science/a.ts', to: 'src/science/b.ts', typeOnly: true, external: false },
      { from: 'src/science/b.ts', to: 'src/science/a.ts', typeOnly: true, external: false },
      {
        from: 'src/app/a.ts',
        to: 'src/runtime/simulation/sampler.ts',
        typeOnly: false,
        external: false,
      },
    ],
  };
  assert.deepEqual(dependencyCycles(graph, true), []);
  const failures = architectureViolations(graph);
  assert.ok(failures.some((value) => value.includes('Layer dependency')));
  assert.ok(failures.some((value) => value.includes('Private runtime dependency')));
  assert.ok(failures.some((value) => value.includes('Dependency cycle (including types)')));
});

test('compiler graph follows aliases, re-exports, dynamic imports and import types', (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'stellune-architecture-'));
  t.after(() => {
    assert.equal(dirname(resolve(fixture)), resolve(tmpdir()));
    rmSync(fixture, { recursive: true, force: true });
  });
  mkdirSync(join(fixture, 'src/core'), { recursive: true });
  writeFileSync(
    join(fixture, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        moduleResolution: 'Bundler',
        module: 'ESNext',
        paths: { '@core/*': ['./src/core/*'] },
      },
    }),
  );
  writeFileSync(
    join(fixture, 'src/core/a.ts'),
    `
    export type { Value } from '@core/b';
    export type Alias = import('./b.ts').Value;
    export const load = () => import('./b.ts');
  `,
  );
  writeFileSync(join(fixture, 'src/core/b.ts'), 'export type Value = number;');
  const graph = buildDependencyGraph(fixture);
  assert.deepEqual(graph.unresolved, []);
  assert.equal(graph.dependencies.length, 3);
  assert.ok(graph.dependencies.every((edge) => edge.to === 'src/core/b.ts'));
  assert.equal(graph.dependencies.filter((edge) => edge.typeOnly).length, 2);
});
