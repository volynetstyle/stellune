import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

export interface Dependency {
  readonly from: string;
  readonly to: string;
  readonly typeOnly: boolean;
  readonly external: boolean;
}
export interface DependencyGraph {
  readonly files: readonly string[];
  readonly dependencies: readonly Dependency[];
  readonly unresolved: readonly string[];
}
const slash = (value: string) => value.replaceAll('\\', '/');

/** Uses the compiler parser/resolver: multiline imports, re-exports, aliases and import types count. */
export function buildDependencyGraph(project: string): DependencyGraph {
  const root = slash(resolve(project));
  const configuration = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
  if (configuration.error)
    throw new Error(ts.flattenDiagnosticMessageText(configuration.error.messageText, '\n'));
  const { options } = ts.parseJsonConfigFileContent(configuration.config, ts.sys, root);
  const files = ts.sys
    .readDirectory(join(root, 'src'), ['.ts', '.tsx', '.mts'])
    .filter((file) => !file.endsWith('.d.ts'))
    .map(slash)
    .sort();
  const dependencies: Dependency[] = [],
    unresolved: string[] = [];
  for (const file of files) {
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    function add(specifier: string, typeOnly: boolean) {
      const bare = specifier.split('?')[0]!;
      const module = ts.resolveModuleName(bare, file, options, ts.sys).resolvedModule;
      let target = module?.resolvedFileName;
      if (!target && bare.startsWith('.')) {
        const asset = resolve(dirname(file), bare);
        if (existsSync(asset) && statSync(asset).isFile()) target = asset;
      }
      if (!target) {
        if (bare.startsWith('.') || bare.startsWith('/'))
          unresolved.push(`${slash(relative(root, file))}: ${specifier}`);
        dependencies.push({
          from: slash(relative(root, file)),
          to: specifier,
          typeOnly,
          external: true,
        });
        return;
      }
      target = slash(target);
      const external = !target.startsWith(root + '/') || target.includes('/node_modules/');
      dependencies.push({
        from: slash(relative(root, file)),
        to: external ? specifier : slash(relative(root, target)),
        typeOnly,
        external,
      });
    }
    function visit(node: ts.Node) {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteralLike(node.moduleSpecifier)
      ) {
        let typeOnly = ts.isImportDeclaration(node)
          ? !!node.importClause?.isTypeOnly
          : node.isTypeOnly;
        if (
          ts.isImportDeclaration(node) &&
          node.importClause?.namedBindings &&
          ts.isNamedImports(node.importClause.namedBindings) &&
          !node.importClause.name
        ) {
          const elements = node.importClause.namedBindings.elements;
          typeOnly ||= elements.length > 0 && elements.every((element) => element.isTypeOnly);
        }
        add(node.moduleSpecifier.text, typeOnly);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        const argument = node.arguments[0];
        if (argument && ts.isStringLiteralLike(argument)) add(argument.text, false);
        else unresolved.push(`${slash(relative(root, file))}: nonliteral dynamic import`);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteralLike(node.argument.literal)
      ) {
        add(node.argument.literal.text, true);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  return { files: files.map((file) => slash(relative(root, file))), dependencies, unresolved };
}

const allowed: Readonly<Record<string, readonly string[]>> = {
  core: ['core'],
  science: ['science', 'core', 'data'],
  observation: ['observation', 'science', 'core', 'data'],
  projection: ['projection', 'core'],
  data: ['data'],
  adapters: ['adapters', 'core', 'science', 'projection', 'data'],
  infrastructure: ['infrastructure', 'adapters', 'core', 'science', 'data'],
  rendering: ['rendering', 'adapters', 'core', 'science', 'observation', 'projection', 'data'],
  runtime: [
    'runtime',
    'core',
    'science',
    'observation',
    'projection',
    'data',
    'adapters',
    'infrastructure',
    'rendering',
  ],
  app: ['app', 'runtime', 'data'],
  server: ['server', 'app', 'runtime', 'data', 'infrastructure'],
};
const layer = (file: string) => file.split('/')[1]!;
const publicRuntime = new Set([
  'api.ts',
  'controls.ts',
  'atmosphere.ts',
  'clientRuntime.ts',
  'index.ts',
  'client.ts',
  'headless.ts',
]);

export function dependencyCycles(graph: DependencyGraph, runtimeOnly = false): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const file of graph.files) adjacency.set(file, []);
  for (const edge of graph.dependencies)
    if (!edge.external && (!runtimeOnly || !edge.typeOnly)) adjacency.get(edge.from)?.push(edge.to);
  let next = 0;
  const indices = new Map<string, number>(),
    low = new Map<string, number>();
  const stack: string[] = [],
    active = new Set<string>(),
    cycles: string[][] = [];
  function visit(file: string) {
    indices.set(file, next);
    low.set(file, next++);
    stack.push(file);
    active.add(file);
    for (const target of adjacency.get(file) ?? []) {
      if (!indices.has(target)) {
        visit(target);
        low.set(file, Math.min(low.get(file)!, low.get(target)!));
      } else if (active.has(target)) low.set(file, Math.min(low.get(file)!, indices.get(target)!));
    }
    if (low.get(file) !== indices.get(file)) return;
    const component: string[] = [];
    let target: string;
    do {
      target = stack.pop()!;
      active.delete(target);
      component.push(target);
    } while (target !== file);
    if (component.length > 1 || adjacency.get(file)?.includes(file)) cycles.push(component.sort());
  }
  for (const file of graph.files) if (!indices.has(file)) visit(file);
  return cycles;
}

export function architectureViolations(graph: DependencyGraph): string[] {
  const violations = graph.unresolved.map((importPath) => `Unresolved import: ${importPath}`);
  for (const file of graph.files)
    if (file !== 'src/index.tsx' && !allowed[layer(file)])
      violations.push(`Unclassified module: ${file}`);
  for (const edge of graph.dependencies) {
    const from = layer(edge.from),
      to = layer(edge.to);
    if (edge.external) {
      if (
        ['core', 'projection', 'observation', 'data'].includes(from) ||
        (from === 'science' && edge.to !== 'astronomy-engine')
      )
        violations.push(`External dependency: ${edge.from} -> ${edge.to}`);
      continue;
    }
    if (edge.from === 'src/index.tsx') {
      if (!['app', 'runtime'].includes(to))
        violations.push(`Composition dependency: ${edge.from} -> ${edge.to}`);
    } else if (!allowed[from]?.includes(to))
      violations.push(`Layer dependency: ${edge.from} -> ${edge.to}`);
    if (
      from === 'app' &&
      to === 'runtime' &&
      !publicRuntime.has(edge.to.slice('src/runtime/'.length))
    )
      violations.push(`Private runtime dependency: ${edge.from} -> ${edge.to}`);
    if (from === 'app' && to === 'data' && !edge.to.startsWith('src/data/localization/'))
      violations.push(`UI data dependency: ${edge.from} -> ${edge.to}`);
    if (
      edge.from.startsWith('src/science/radiometry/') &&
      to === 'science' &&
      !edge.to.startsWith('src/science/radiometry/')
    )
      violations.push(`Radiometry primitive depends on a higher model: ${edge.from} -> ${edge.to}`);
  }
  for (const cycle of dependencyCycles(graph))
    violations.push(`Dependency cycle (including types): ${cycle.join(' <-> ')}`);
  return violations;
}

export function sourceInventory(project: string): string[] {
  const result: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = join(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else result.push(slash(relative(project, file)));
    }
  };
  walk(join(project, 'src'));
  return result.sort();
}
