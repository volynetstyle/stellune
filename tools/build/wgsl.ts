// WGSL fragments share names across runtime shader modules. Keep the union of
// declarations reachable from any stage, including references in attributes
// and in branches controlled by pipeline overrides.
const STAGES = new Set(['compute', 'vertex', 'fragment']);
const DIRECTIVES = new Set(['enable', 'requires', 'diagnostic', 'const_assert']);
const DECLARATIONS = new Set(['fn', 'struct', 'alias', 'var', 'const', 'override']);
const BLANKSPACE = /[\t\n\v\f\r \u0085\u200e\u200f\u2028\u2029]/u;
const IDENTIFIER = /[_\p{XID_Start}][\p{XID_Continue}]*/uy;
const NUMBER =
  /(?:0[xX](?:[\da-fA-F]*\.[\da-fA-F]+|[\da-fA-F]+\.[\da-fA-F]*|[\da-fA-F]+)[pP][+-]?\d+[fh]?|0[xX](?:[\da-fA-F]*\.[\da-fA-F]+|[\da-fA-F]+\.[\da-fA-F]*|[\da-fA-F]+[iu]?)|(?:\d*\.\d+|\d+\.\d*)(?:[eE][+-]?\d+)?[fh]?|\d+[eE][+-]?\d+[fh]?|\d+[iufh]?)/y;
const SYMBOL = /<<=|>>=|->|&&|\|\||<<|>>|==|!=|<=|>=|\+\+|--|[+\-*/%&|^]=|[{}()[\],:;@.+\-*/%&|^!~<>=]/y;
const JOINED_SYMBOLS = new Set([
  '->',
  '&&',
  '||',
  '<<',
  '>>',
  '==',
  '!=',
  '<=',
  '>=',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '//',
  '/*',
  '*/',
]);

type Token = { value: string; kind: 'identifier' | 'number' | 'symbol'; offset: number };
type Declaration = { name?: string; root: boolean; tokens: Token[] };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const lineBreak = /[\n\v\f\r\u0085\u2028\u2029]/g;
  let offset = 0;
  while (offset < source.length) {
    if (BLANKSPACE.test(source[offset]!)) {
      offset++;
      continue;
    }
    if (source.startsWith('//', offset)) {
      lineBreak.lastIndex = offset + 2;
      offset = lineBreak.exec(source)?.index ?? source.length;
      continue;
    }
    if (source.startsWith('/*', offset)) {
      offset += 2;
      let depth = 1;
      while (depth && offset < source.length) {
        if (source.startsWith('/*', offset)) {
          depth++;
          offset += 2;
        } else if (source.startsWith('*/', offset)) {
          depth--;
          offset += 2;
        } else {
          offset++;
        }
      }
      if (depth) throw new Error('Unterminated WGSL block comment');
      continue;
    }
    IDENTIFIER.lastIndex = NUMBER.lastIndex = SYMBOL.lastIndex = offset;
    const identifier = IDENTIFIER.exec(source);
    const number = identifier ? null : NUMBER.exec(source);
    const value = identifier?.[0] ?? number?.[0] ?? SYMBOL.exec(source)?.[0];
    if (!value) throw new Error(`Unrecognized WGSL token at offset ${offset}`);
    tokens.push({ value, offset, kind: identifier ? 'identifier' : number ? 'number' : 'symbol' });
    offset += value.length;
  }
  return tokens;
}

function closingToken(tokens: Token[], start: number, open: string, close: string): number {
  let depth = 1;
  for (let i = start + 1; i < tokens.length; i++) {
    if (tokens[i]!.value === open) depth++;
    if (tokens[i]!.value === close && --depth === 0) return i;
  }
  throw new Error(`Unclosed WGSL ${open} at offset ${tokens[start]!.offset}`);
}

function nextToken(tokens: Token[], start: number, value: string): number {
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i]!.value === value) return i;
  }
  throw new Error(`Expected WGSL ${value}`);
}

function declarations(source: string): Declaration[] {
  // Remove diagnostic views before tracing reachability, including fields inside structs.
  const release = source.replace(/^[ \t]*\/\/ #if DEV\b[\s\S]*?^[ \t]*\/\/ #endif.*$/gm, '');
  if (/^[ \t]*\/\/ #(?:if DEV|endif)\b/m.test(release)) throw new Error('Unpaired WGSL DEV marker');
  const tokens = tokenize(release);
  const result: Declaration[] = [];
  let pos = 0;
  while (pos < tokens.length) {
    if (tokens[pos]!.value === ';') {
      pos++;
      continue;
    }
    const start = pos;
    let stage = false;
    while (tokens[pos]?.value === '@') {
      stage ||= STAGES.has(tokens[pos + 1]?.value ?? '');
      pos += 2;
      if (tokens[pos]?.value === '(') pos = closingToken(tokens, pos, '(', ')') + 1;
    }
    const kind = tokens[pos]?.value ?? '';
    const directive = DIRECTIVES.has(kind);
    if (!directive && !DECLARATIONS.has(kind)) throw new Error(`Unsupported WGSL declaration: ${kind}`);
    let nameAt = pos + 1;
    if (kind === 'var' && tokens[nameAt]?.value === '<') nameAt = nextToken(tokens, nameAt + 1, '>') + 1;
    const name = directive ? undefined : tokens[nameAt]?.value;
    if (!directive && tokens[nameAt]?.kind !== 'identifier') throw new Error(`Missing WGSL ${kind} name`);
    pos =
      kind === 'fn' || kind === 'struct'
        ? closingToken(tokens, nextToken(tokens, nameAt + 1, '{'), '{', '}') + 1
        : nextToken(tokens, nameAt, ';') + 1;
    result.push({ name, root: directive || stage || kind === 'override', tokens: tokens.slice(start, pos) });
  }
  return result;
}

function needsSpace(a: Token, b: Token): boolean {
  if (a.offset + a.value.length === b.offset) return false;
  if (a.kind !== 'symbol' && b.kind !== 'symbol') return true;
  if ((a.kind === 'number' && b.value === '.') || (a.value === '.' && b.kind === 'number')) return true;
  return JOINED_SYMBOLS.has(a.value.at(-1)! + b.value[0]!);
}

function minify(tokens: Token[]): string {
  return tokens.map((token, i) => (i && needsSpace(tokens[i - 1]!, token) ? ' ' : '') + token.value).join('');
}

export function optimizeWgsl(sources: ReadonlyMap<string, string>) {
  const files = new Map<string, Declaration[]>();
  const byName = new Map<string, Declaration[]>();
  const live = new Set<Declaration>();
  const pending: Declaration[] = [];
  const keep = (declaration: Declaration) => {
    if (live.has(declaration)) return;
    live.add(declaration);
    pending.push(declaration);
  };

  for (const [path, source] of sources) {
    let parsed: Declaration[];
    try {
      parsed = declarations(source);
    } catch (error) {
      throw new Error(`${path}: ${(error as Error).message}`, { cause: error });
    }
    files.set(path, parsed);
    for (const declaration of parsed) {
      if (declaration.name) {
        const matches = byName.get(declaration.name) ?? [];
        matches.push(declaration);
        byName.set(declaration.name, matches);
      }
      if (declaration.root) keep(declaration);
    }
  }
  while (pending.length) {
    for (const token of pending.pop()!.tokens) {
      for (const declaration of byName.get(token.value) ?? []) keep(declaration);
    }
  }
  return new Map(
    [...files].map(([path, parsed]) => {
      const retained = parsed.filter((declaration) => live.has(declaration));
      return [
        path,
        {
          code: retained.map((declaration) => minify(declaration.tokens)).join('') + '\n',
          removed: parsed.length - retained.length,
        },
      ];
    }),
  );
}
