// Names of src that nothing in src reads. Every declaration is asked of the compiler's language service, so a name that is
// spelled the same elsewhere does not count. For each: how often it is read in src, and by tests, checks and tools.
//   node names.mts <checkout> --shard=1/6
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import ts from 'typescript';
const root = resolve(process.argv[2]!),
  [part, parts] = process.argv.find((a) => a.startsWith('--shard='))!.slice(8).split('/').map(Number) as [number, number];
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(root + '/tsconfig.json', (f) => readFileSync(f, 'utf8')).config, ts.sys, root);
const text = new Map<string, string>();
const host: ts.LanguageServiceHost = {
  getScriptFileNames: () => config.fileNames,
  getScriptVersion: () => '1',
  getScriptSnapshot: (f) => {
    if (!text.has(f)) { if (!existsSync(f)) return; text.set(f, readFileSync(f, 'utf8')); }
    return ts.ScriptSnapshot.fromString(text.get(f)!);
  },
  getCurrentDirectory: () => root,
  getCompilationSettings: () => config.options,
  getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
  fileExists: ts.sys.fileExists, readFile: ts.sys.readFile, readDirectory: ts.sys.readDirectory, directoryExists: ts.sys.directoryExists, getDirectories: ts.sys.getDirectories,
};
const service = ts.createLanguageService(host), program = service.getProgram()!;
const own = config.fileNames.filter((f) => relative(root, f).replaceAll('\\', '/').startsWith('src/')).sort().filter((_, i) => i % parts === part - 1);
const place = (f: string) => relative(root, f).replaceAll('\\', '/');
/** ({ x } = o): an object literal on the left of an assignment. */
const assigned = (n: ts.Node): boolean => !!n.parent && ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && n.parent.left === n;
const rows: string[] = [];
let asked = 0;
for (const file of own) {
  const source = program.getSourceFile(file)!;
  const names: { node: ts.Node; kind: string }[] = [];
  const add = (node: ts.Node | undefined, kind: string) => { if (node && ts.isIdentifier(node)) names.push({ node, kind }); };
  const visit = (node: ts.Node, top: boolean) => {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) add(node.name, 'type');
    else if (ts.isFunctionDeclaration(node)) add(node.name, 'function');
    else if (ts.isClassDeclaration(node)) add(node.name, 'class');
    else if (ts.isEnumDeclaration(node)) add(node.name, 'enum');
    else if (ts.isPropertySignature(node) || ts.isMethodSignature(node)) add(node.name, 'field');
    else if (ts.isPropertyDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessor(node)) add(node.name, 'member');
    else if (ts.isVariableDeclaration(node) && top) {
      if (ts.isIdentifier(node.name)) add(node.name, 'constant');
      else node.name.elements.forEach((e) => ts.isBindingElement(e) && add(e.name, 'constant'));
      if (node.initializer && ts.isObjectLiteralExpression(node.initializer))
        {}
    } else if (ts.isParameter(node) && ts.isConstructorDeclaration(node.parent) && node.modifiers?.length) add(node.name, 'member');
    const inside = top && (ts.isSourceFile(node) || ts.isVariableStatement(node) || ts.isVariableDeclarationList(node));
    ts.forEachChild(node, (c) => visit(c, inside || (top && ts.isSourceFile(node))));
  };
  visit(source, true);
  for (const { node, kind } of names) {
    asked++;
    const found = service.findReferences(file, node.getStart(source)) ?? [];
    const read = { src: 0, same: 0, spec: 0, tests: 0, checks: 0, tools: 0 } as Record<string, number>;
    for (const symbol of found)
      for (const r of symbol.references) {
        const at = place(r.fileName), dir = at.split('/')[0]!;
        // An import alone is no use.
        const s = program.getSourceFile(r.fileName);
        let n: ts.Node | undefined = s && (ts as any).getTokenAtPosition(s, r.textSpan.start);
        const token = n;
        // Taken out of an object by name: { x } = o, { x: y } = o. The language service calls it a write.
        const taken = token?.parent && ts.isBindingElement(token.parent) && ts.isObjectBindingPattern(token.parent.parent) && (token.parent.propertyName ?? token.parent.name) === token;
        const patterned = token?.parent && (ts.isShorthandPropertyAssignment(token.parent) || ts.isPropertyAssignment(token.parent)) && assigned(token.parent.parent);
        // o.x++, o.x += 1 read what they write only for itself.
        if (!taken && !patterned && (r.isDefinition || r.isWriteAccess)) {
          if (!(token?.parent && ts.isShorthandPropertyAssignment(token.parent) && kind !== 'field' && kind !== 'entry')) continue;
        }
        while (n && !ts.isImportDeclaration(n) && !ts.isExportDeclaration(n) && !ts.isSourceFile(n)) n = n.parent;
        if (n && !ts.isSourceFile(n)) continue;
        read[r.fileName === file ? 'same' : dir in read ? dir : 'tools']!++;
      }
    const exported = !!ts.getCombinedModifierFlags(node.parent as ts.Declaration) && !!(ts.getCombinedModifierFlags(node.parent as ts.Declaration) & ts.ModifierFlags.Export);
    const others = Object.entries(read).filter(([k, v]) => v && k !== 'src' && k !== 'same').map(([k, v]) => `${k} ${v}`).join(', ');
    const at = `${place(file)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
    if (!read.src && !read.same) rows.push(`UNREAD   ${kind.padEnd(9)} ${node.getText(source).padEnd(28)} ${at.padEnd(44)} ${others}`);
    else if (exported && !read.src && !others) rows.push(`LOCAL    ${kind.padEnd(9)} ${node.getText(source).padEnd(28)} ${at.padEnd(44)} exported, read only here`);
  }
}
console.log(rows.sort().join('\n'));
console.log(`${asked} names of ${own.length} files asked`);
