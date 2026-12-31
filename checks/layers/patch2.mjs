// Quant 1.7.0 with a context for effects alone. An effect has no subscribers, so its firstSub holds the context: no new field.
import { readFileSync, writeFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
const edit = (file, pairs) => {
  let s = readFileSync(`${dir}/${file}`, 'utf8');
  for (const [a, b] of pairs) { if (s.split(a).length !== 2) throw Error(`${file}: ${a}`); s = s.replace(a, () => b); }
  writeFileSync(`${dir}/${file}`, s);
};
edit('index.js', [
  ['i=t.o(t.e)', 'i=(f&16)!==0?t.o(t.a):t.o(t.e)'],
  ['t.e=void 0,L(t)', 't.e=void 0,t.a=null,L(t)'],
  ['Ct=function(t){const n=vt(t,!0);', 'Ct=function(t,ctx){const n=vt(t,!0);ctx!==void 0&&(n.a=ctx);'],
]);
edit('index.development.js', [
  ['n.fn(n.value)', '(due & 16) !== 0 ? n.fn(n.firstSub) : n.fn(n.value)'],
  ['w.value = void 0, dispose(w)', 'w.value = void 0, w.firstSub = null, dispose(w)'],
  ['effect = function(fn) {\n  const effectNode = watcher(fn, !0);', 'effect = function(fn, ctx) {\n  const effectNode = watcher(fn, !0);\n  if (ctx !== void 0) effectNode.firstSub = ctx;'],
]);
