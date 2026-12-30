// Like reflex-quant's graph-fields, limit esbuild's name-based rewrite to private runtime data.
// The worker protocol, JSON manifests, reactive settings and WebGPU dictionaries keep their keys.
import { join } from 'node:path';
import ts from 'typescript';

const schemas: Record<string, string[]> = {
  'astro/apparent.ts': ['ObserverState', 'ApparentBody'],
  'astro/sky.ts': ['ObservedBody', 'ObservedPlanet', 'Sky'],
  'astro/earth.ts': ['EarthOrientation', 'ObserverFrame'],
  'astro/survey.ts': ['StarSurvey', 'TileOrder'],
  'render/frame.ts': ['Targets', 'RenderState'],
  'render/state.ts': ['Source', 'PointBody', 'ViewState', 'LightingState', 'FrameState'],
  'render/sky.ts': ['SkyMap', 'SkyCoverage'],
  'render/skyTable.ts': ['SkyTable'],
  'render/starTiles.ts': ['StarTiles'],
  'render/display.ts': ['Display', 'DisplaySurface'],
  'render/atmosphere.ts': ['Atmosphere'],
  'render/scene.ts': ['Scene'],
  'render/points.ts': ['Points'],
};

export function fieldMap(root: string) {
  const config = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
  if (config.error) throw Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const { fileNames, options } = ts.parseJsonConfigFileContent({ ...config.config, include: ['src'] }, ts.sys, root);
  const program = ts.createProgram(fileNames, options);
  const checker = program.getTypeChecker();
  const files = program
    .getSourceFiles()
    .filter((f) => !f.isDeclarationFile && !program.isSourceFileFromExternalLibrary(f));
  const owned = new Set<ts.Node>();
  const uses = new Map<string, number>();
  for (const [path, names] of Object.entries(schemas)) {
    const file = program.getSourceFile(join(root, 'src', path));
    for (const name of names) {
      const shape = file?.statements.find(
        (s) => (ts.isInterfaceDeclaration(s) || ts.isClassDeclaration(s)) && s.name?.text === name,
      );
      if (!shape || !(ts.isInterfaceDeclaration(shape) || ts.isClassDeclaration(shape)))
        throw Error(`Unknown internal type ${path}#${name}`);
      for (const member of shape.members) {
        if (!member.name || !ts.isIdentifier(member.name) || member.name.text.length < 3) continue;
        owned.add(member);
        uses.set(member.name.text, 0);
      }
    }
  }

  // A spelling used by even one other shape stays public. Dynamic access and
  // reflection reserve the shape, including lookups through unions and intersections.
  const reserved = new Set<string>();
  function check(name: string, symbol?: ts.Symbol) {
    reserved.add(name);
    if (!uses.has(name)) return;
    if (!symbol?.declarations?.length || !symbol.declarations.every((d) => owned.has(d))) uses.delete(name);
    else uses.set(name, uses.get(name)! + 1);
  }
  function reserve(type: ts.Type) {
    if (type.isUnionOrIntersection()) type.types.forEach(reserve);
    else for (const key of type.getProperties()) if (uses.has(key.name)) uses.delete(key.name);
  }
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node)) check(node.text);
    else if (ts.isPropertyAccessExpression(node)) {
      check(node.name.text, uses.has(node.name.text) ? checker.getSymbolAtLocation(node.name) : undefined);
    } else if (ts.isElementAccessExpression(node) && !ts.isStringLiteralLike(node.argumentExpression)) {
      reserve(checker.getTypeAtLocation(node.expression));
    } else if (ts.isForInStatement(node)) {
      reserve(checker.getTypeAtLocation(node.expression));
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      reserve(checker.getTypeAtLocation(node.right));
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      ['Object', 'Reflect', 'JSON'].includes(node.expression.expression.text)
    ) {
      if (node.expression.name.text !== 'assign')
        for (const arg of node.arguments) reserve(checker.getTypeAtLocation(arg));
    } else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
      // A component's prop, or an element's property that the compiled JSX writes.
      check(node.name.text);
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      if (ts.isIdentifier(key)) check(key.text);
    } else if (
      ts.isObjectLiteralElementLike(node) &&
      ts.isObjectLiteralExpression(node.parent) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      const key = node.name.text;
      const context = uses.has(key) && checker.getContextualType(node.parent);
      check(key, context ? checker.getPropertyOfType(context, key) : undefined);
    } else if (
      ts.isClassElement(node) ||
      ts.isTypeElement(node) ||
      ts.isEnumMember(node) ||
      (ts.isParameter(node) && ts.isConstructorDeclaration(node.parent) && node.modifiers?.length)
    ) {
      if (node.name && ts.isIdentifier(node.name)) {
        reserved.add(node.name.text);
        if (!owned.has(node)) uses.delete(node.name.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  files.forEach(visit);

  // Give every module the same map. Shortest names go to the most frequent properties.
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const cache: Record<string, string> = {};
  let index = 0;
  for (const [field, count] of [...uses].sort((a, b) => b[1] - a[1])) {
    if (!count) continue;
    let key: string;
    do {
      const n = index++;
      const prefix = Math.floor(n / alphabet.length);
      if (prefix > alphabet.length) throw Error('Internal property alphabet exhausted');
      key = (prefix ? alphabet[prefix - 1]! : '') + alphabet[n % alphabet.length]!;
    } while (reserved.has(key));
    if (key.length < field.length) cache[field] = key;
  }
  return cache;
}
