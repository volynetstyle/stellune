import { writeFileEnsured, projectRoot } from './lib/project.ts';
import {
  buildDependencyGraph,
  architectureViolations,
  dependencyCycles,
} from './architecture/dependencies.ts';

const graph = buildDependencyGraph(projectRoot);
const violations = architectureViolations(graph);
const report = process.argv
  .find((value) => value.startsWith('--report='))
  ?.slice('--report='.length);
if (report)
  await writeFileEnsured(
    report,
    JSON.stringify({ ...graph, cycles: dependencyCycles(graph), violations }, null, 2) + '\n',
  );
console.log(
  `Architecture: ${graph.files.length} modules, ${graph.dependencies.length} imports, ${dependencyCycles(graph).length} cycles.`,
);
if (violations.length) {
  console.error(violations.join('\n'));
  process.exitCode = 1;
}
