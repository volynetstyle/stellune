// What else nothing uses: shaders, styles, files, packages, checks.   node rest.mts <checkout>
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
const root = process.argv[2]!;
const walk = (d: string): string[] => !existsSync(d) ? [] : readdirSync(d).flatMap((n) => (n === 'node_modules' || n === 'out' || n.startsWith('.') ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const read = (f: string) => readFileSync(f, 'utf8'), rel = (f: string) => relative(root, f).replaceAll('\\', '/');
const src = walk(join(root, 'src')), code = src.filter((f) => /\.(ts|tsx|html)$/.test(f)), wgsl = src.filter((f) => f.endsWith('.wgsl'));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/(?! #).*$/gm, '');
const noDev = (s: string) => s.replace(/^\s*\/\/ #if DEV[^\n]*\n[\s\S]*?^\s*\/\/ #endif.*$/gm, '');
const plain = strip(code.map(read).join('\n'));
const count = (s: string, w: string) => s.match(new RegExp(`(?<![\\w$])${w}(?![\\w$])`, 'g'))?.length ?? 0;
for (const [title, cut] of [['shaders', (s: string) => s], ['shaders without their DEV parts', noDev]] as const) {
  console.log(`== ${title}`);
  const parts = wgsl.map((f) => [rel(f), strip(cut(read(f)))] as const), all = parts.map((p) => p[1]).join('\n');
  for (const [f, s] of parts) {
    for (const m of s.matchAll(/^\s*(?:@\w+(?:\([^)]*\))?\s*)*(fn|const|struct|alias|override|var(?:<[^>]*>)?)\s+(\w+)/gm)) {
      if (/^\s{2,}/.test(m[0].replace(/^\n+/, '')) && m[1] !== 'fn') continue; // a local
      if (count(all, m[2]!) === 1 && !count(plain, m[2]!) && !new RegExp(`['"\`]${m[2]}`).test(plain)) console.log(`  ${f}  ${m[1]} ${m[2]}`);
    }
    for (const m of s.matchAll(/struct\s+(\w+)\s*\{([^}]*)\}/g))
      for (const field of m[2]!.matchAll(/(?:^|[,{\n])\s*(?:@\w+(?:\([^)]*\))?\s*)*(\w+)\s*:/g))
        if (!new RegExp(`\\.${field[1]}(?!\\w)`).test(all)) console.log(`  ${f}  ${m[1]}.${field[1]} is never read by name`);
  }
}
console.log('== styles whose class or id is named nowhere');
const words = new Set(code.map(read).join('\n').match(/[\w-]+/g));
for (const f of src.filter((x) => x.endsWith('.css'))) {
  const s = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{[^{}]*\}/g, ' {} ').replace(/url\([^)]*\)/g, '');
  const missing = new Set([...s.matchAll(/[.#]([a-zA-Z][\w-]*)/g)].map((m) => m[1]!).filter((w) => !words.has(w)));
  const all = code.map(read).join('\n');
  const vars = new Set([...read(f).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));
  const css = src.filter((x) => x.endsWith('.css')).map(read).join('\n');
  console.log(' ', rel(f), [...missing].join(' ') || 'none', '| unread variables:', [...vars].filter((v) => !css.includes(`var(${v}`) && !all.includes(v)).join(' ') || 'none');
}
console.log('== files of src that no other names');
const every = [...src, join(root, 'vite.config.ts'), join(root, 'index.html'), ...walk(join(root, 'tools/build'))].filter((f) => /\.(ts|tsx|mts|html|css)$/.test(f));
for (const f of src) {
  const b = basename(f), bare = b.replace(/\.(ts|tsx)$/, '');
  if (!every.some((g) => g !== f && (read(g).includes(b) || read(g).includes('/' + bare + "'")))) console.log(' ', rel(f));
}
console.log('== public files that src, tools/build and other public texts do not name');
const pub = walk(join(root, 'public')), texts = every.map(read).join('\n') + pub.filter((f) => /\.(json|txt|webmanifest|html)$/.test(f) && statSync(f).size < 4e6).map(read).join('\n');
const groups = new Map<string, number>();
for (const f of pub) if (!texts.includes(basename(f)) && !texts.includes(basename(f).replace(/\.\w+$/, ''))) { const d = rel(f).split('/').slice(0, -1).join('/'); groups.set(d, (groups.get(d) ?? 0) + 1); if (groups.get(d)! <= 3) console.log(' ', rel(f), statSync(f).size); }
console.log(' ', [...groups].map(([d, n]) => `${d}: ${n}`).join('; '));
console.log('== checks: scripts that the CI does not run, and files that nothing names');
const pkg = JSON.parse(read(join(root, 'package.json'))), ci = read(join(root, '.github/workflows/ci.yml'));
for (const name of Object.keys(pkg.scripts)) if (/^check:/.test(name) && !new RegExp(`pnpm ${name}(?![\\w-])`).test(ci)) console.log('  not in the CI:', name, pkg.scripts[name]);
const dev = [...walk(join(root, 'checks')), ...walk(join(root, 'tools')), ...walk(join(root, 'tests')), join(root, 'package.json'), join(root, 'README.md'), ...walk(join(root, 'spec')).filter((f) => /\.(md|ts)$/.test(f)), join(root, '.github/workflows/ci.yml')];
for (const f of [...walk(join(root, 'checks')), ...walk(join(root, 'tools'))]) if (statSync(f).size < 2e6 && !dev.some((g) => g !== f && statSync(g).size < 3e6 && read(g).includes(basename(f)))) console.log('  named by nothing:', rel(f), statSync(f).size);
console.log('== packages that nothing imports');
const lines = [...every, ...dev, ...src.filter((f) => f.endsWith('.css')), join(root, 'eslint.config.js'), join(root, 'tsconfig.json')].filter((f) => basename(f) !== 'package.json' && existsSync(f) && statSync(f).size < 3e6).map(read).join('\n');
for (const d of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) if (!lines.includes(d)) console.log(' ', d);
