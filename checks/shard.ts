// Splits a check over parallel jobs: `--shard=2/4` takes every fourth item from the second. Cost tends to grow along
// a list of cases, so neighbours go to different jobs. Without the option a run takes the whole list.
const option = process.argv.find((a) => a.startsWith('--shard='))?.slice('--shard='.length);

/** The command line's plain arguments: names to select, without the options. */
export const named = process.argv.slice(2).filter((a) => !a.startsWith('--'));

export function shard<T>(items: readonly T[]): T[] {
  if (option === undefined) return [...items];
  const [part, parts] = option.split('/').map(Number) as [number, number];
  if (!(Number.isInteger(part) && Number.isInteger(parts) && part >= 1 && part <= parts))
    throw new Error(`--shard=${option}: expected 1/n to n/n`);
  const own = items.filter((_, i) => i % parts === part - 1);
  if (!own.length) throw new Error(`--shard=${option} holds none of ${items.length} cases`);
  return own;
}
