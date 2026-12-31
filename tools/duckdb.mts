// Parquet through the program of DuckDB (https://duckdb.org, MIT; v2.0.1 was used), as rows of text.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

/** The files name-N.parquet anywhere in a directory, as a list of SQL. */
export function filesOf(directory: string, name: string) {
  const files = readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((f) => new RegExp(`(^|[\\\\/])${name}-\\d+\\.parquet$`).test(f))
    .map((f) => `'${join(directory, f).replaceAll('\\', '/')}'`);
  if (!files.length) throw Error(`No ${name}-N.parquet in ${directory}`);
  return `[${files.join(', ')}]`;
}

/** The output of a query as CSV without a header; what is not there (NULL) is empty. */
export function duck(program: string, query: string) {
  const child = spawn(program, ['-csv', '-noheader', '-nullvalue', '', '-c', query], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code ? reject(Error(`duckdb: ${code}`)) : resolve()));
  });
  done.catch(() => {});
  return { stdout: child.stdout, done };
}

/** The rows of a query. No field may hold a comma. */
export async function* duckRows(program: string, query: string) {
  const { stdout, done } = duck(program, query);
  for await (const line of createInterface({ input: stdout })) if (line) yield line.split(',');
  await done;
}
