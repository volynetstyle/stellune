// Where each source of Gaia DR4 lies in the archive of ESA → public/data/sky/archive.json and archive/{pixel}.bin.
//
// ESA gives the whole of gaia_source as Parquet files on a CDN that any page may read, also a range of bytes. They are ordered by
// source_id, which begins with the source's HEALPix pixel, and each column is cut into pages of 20,000 rows that are packed on their
// own. So the sources of a small field are in a few pages, and a page of the nine columns that Stellune needs is 1 MB. The files say
// themselves where their pages begin, but in footers of 75 kB with 123 columns and indexes beside them. That is read here once.
//
//   node --experimental-strip-types tools/build-archive.mts        reads 2,813 footers, about 2 GB
//
// The format is that of src/astro/archive.ts, which reads it.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { parquetMetadataAsync, readColumnIndex, readOffsetIndex } from 'hyparquet';
import { COLUMNS, PART_ORDER, pathOf, partWords, type ArchiveManifest } from '../src/astro/archive.ts';
import { gaiaPixel, pixels } from '../src/astro/healpix.ts';

const ADDRESS = 'https://cdn.gea.esac.esa.int/Gaia/gdr4/GaiaSource/';
const OUT = fileURLToPath(new URL('../public/data/sky/', import.meta.url));
const TAIL = 700_000,
  AT_ONCE = 24;

async function get(url: string, range?: [number, number]) {
  for (let tries = 0; ; tries++)
    try {
      const response = await fetch(url, range && { headers: { Range: `bytes=${range[0]}-${range[1] - 1}` } });
      if (response.status !== (range ? 206 : 200)) throw new Error(`${url} answered ${response.status}`);
      return await response.arrayBuffer();
    } catch (error) {
      if (tries === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** tries));
    }
}

interface Page {
  first: bigint;
  last: bigint;
  file: string;
  rows: number;
  /** Offset and size of each column's page, its header with it. */
  at: [number, number][];
}

/** The pages of a file, after a check that they are what the reader takes for granted. */
async function pagesOf(path: string, size: number): Promise<Page[]> {
  const from = Math.max(0, size - TAIL),
    tail = await get(ADDRESS + path, [from, size]);
  const slice = async (a: number, b = size) =>
    a >= from ? tail.slice(a - from, b - from) : get(ADDRESS + path, [a, b]);
  const meta = await parquetMetadataAsync({ byteLength: size, slice });
  const [, region, sector, part] =
    /^data\/region=(\w+)\/sector_(\d+)\/GaiaSource_\w+_\d+_(\d+)\.parquet$/.exec(path) ?? [];
  const file = `${region}/${sector}/${part}`;
  if (pathOf(file) !== path) throw new Error(`${path} has another form`);
  const out: Page[] = [];
  for (const group of meta.row_groups) {
    const total = Number(group.num_rows);
    let pages: Page[] | undefined;
    for (const name of COLUMNS) {
      const column = group.columns.find((c) => c.meta_data?.path_in_schema.join('.') === name);
      const data = column?.meta_data,
        element = meta.schema.find((s) => s.name === name);
      if (!column || !data || !element) throw new Error(`${path} has no ${name}`);
      const type = name === 'source_id' ? 'INT64' : /^(phot|bp_rp|radial)/.test(name) ? 'FLOAT' : 'DOUBLE';
      if (data.codec !== 'ZSTD' || data.type !== type || element.repetition_type !== 'OPTIONAL')
        throw new Error(`${path}: ${name} is ${data.codec} ${data.type} ${element.repetition_type}`);
      if (
        data.dictionary_page_offset !== undefined ||
        data.encodings.some((e) => !['PLAIN', 'RLE', 'BIT_PACKED'].includes(e))
      )
        throw new Error(`${path}: ${name} is encoded as ${data.encodings.join()}`);
      const read = async (offset?: bigint, length?: number) => ({
        view: new DataView(await slice(Number(offset), Number(offset) + length!)),
        offset: 0,
      });
      const { page_locations: found } = readOffsetIndex(
        await read(column.offset_index_offset, column.offset_index_length),
      );
      if (!pages) {
        const { min_values, max_values } = readColumnIndex(
          await read(column.column_index_offset, column.column_index_length),
          element,
        );
        pages = found.map((page, k) => ({
          first: BigInt(min_values[k] as unknown as bigint),
          last: BigInt(max_values[k] as unknown as bigint),
          file,
          rows: Number(found[k + 1]?.first_row_index ?? total) - Number(page.first_row_index),
          at: [],
        }));
      }
      let row = 0;
      if (found.length !== pages.length) throw new Error(`${path}: ${name} has ${found.length} pages`);
      for (const [k, page] of found.entries()) {
        if (Number(page.first_row_index) !== row) throw new Error(`${path}: the pages of ${name} are cut elsewhere`);
        row += pages[k]!.rows;
        pages[k]!.at.push([Number(page.offset), page.compressed_page_size]);
      }
    }
    out.push(...pages!);
  }
  if (out.reduce((n, page) => n + page.rows, 0) !== Number(meta.num_rows)) throw new Error(`${path} lacks rows`);
  return out;
}

const listed = new TextDecoder()
  .decode(await get(ADDRESS + '_data_file_sizes.txt'))
  .trim()
  .split('\n')
  .map((line) => line.split(/\s+/))
  .filter(([path]) => path!.endsWith('.parquet'))
  .map(([path, size]) => [path!.replace(/^\.\//, ''), Number(size)] as const);
const pages: Page[] = [],
  queue = [...listed];
let done = 0;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      pages.push(...(await pagesOf(...next)));
      if (++done % 250 === 0) console.log(`${done} of ${listed.length} files`);
    }
  }),
);
pages.sort((a, b) => (a.first < b.first ? -1 : 1));
for (const [k, page] of pages.entries())
  if (page.last < page.first || (k && pages[k - 1]!.last >= page.first))
    throw new Error(`The pages overlap at ${page.first}`);
const files = [...new Set(pages.map((page) => page.file))];
const place = new Map(files.map((file, i) => [file, i]));
const firstRow: number[] = [];
let rows = 0;
for (const page of pages) {
  firstRow.push(rows);
  rows += page.rows;
}

rmSync(OUT + 'archive', { recursive: true, force: true });
mkdirSync(OUT + 'archive', { recursive: true });
/** Of a source, its pixel of the parts. */
const partOf = (id: bigint) => Math.floor(gaiaPixel(id) / 4 ** (12 - PART_ORDER));
let bytes = 0,
  k = 0;
const parts = Array.from({ length: pixels(PART_ORDER) }, (_, part): ArchiveManifest['parts'][number] => {
  // A page that reaches into two parts is in both.
  while (k && partOf(pages[k - 1]!.last) >= part) k--;
  while (partOf(pages[k]!.last) < part) k++;
  const own: number[] = [];
  for (; k < pages.length && partOf(pages[k]!.first) <= part; k++) own.push(k);
  if (!own.length) throw new Error(`No sources in part ${part}`);
  const words = partWords(own.map((i) => ({ ...pages[i]!, row: firstRow[i]!, file: place.get(pages[i]!.file)! })));
  const packed = gzipSync(words, { level: 9 });
  writeFileSync(`${OUT}archive/${part}.bin`, packed);
  bytes += packed.length;
  return [
    own.length,
    firstRow[own[0]!]!,
    packed.length,
    createHash('sha256').update(packed).digest('hex').slice(0, 16),
  ];
});
const manifest: ArchiveManifest = {
  source: 'Gaia DR4, gaia_source (ESA/Gaia/DPAC), where its pages lie',
  license: 'CC BY-NC 3.0 IGO',
  address: ADDRESS,
  rows,
  files,
  parts,
};
writeFileSync(OUT + 'archive.json', JSON.stringify(manifest) + '\n');
console.log({
  files: files.length,
  pages: pages.length,
  rows,
  largest: Math.max(...parts.map((p) => p[2])),
  MB: bytes / 1e6,
});
if (rows !== 2_000_033_276) throw new Error(`Gaia DR4 has 2,000,033,276 sources, and here are ${rows}`);
