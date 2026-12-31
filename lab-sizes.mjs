import { readdirSync, readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
const sum = {};
let n = 0;
for (const e of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (!e.isFile()) continue;
  const f = `${e.parentPath}/${e.name}`;
  if (/sky\/(gaia|sources|archive)\//.test(f) && n++ % 20) continue;
  const b = readFileSync(f);
  const k = f.replace(/^dist\//, '').split('/').slice(0, 3).join('/').replace(/\/[^/]*\./, '/*.');
  const s = (sum[k] ??= [0, 0, 0]);
  s[0]++; s[1] += b.length;
  s[2] += brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length;
}
for (const [k, [c, a, z]] of Object.entries(sum)) console.log(k, c, a, z, (z / a).toFixed(2));
