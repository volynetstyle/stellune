// Where NASA keeps what it has published of the space station: a folder for each date in an open store, from September 2020 on,
// some three in a week. Browsers cannot read it (it sends no CORS header); nothing here runs in one.
const STORE = 'https://nasa-public-data.s3.amazonaws.com/',
  FOLDERS = 'iss-coords/';
export const SOURCE = `NASA, Johnson Space Center, FOD/TOPO: ${STORE}${FOLDERS}<date>/ISS_OEM/ISS.OEM_J2K_EPH.txt`;

/** A file, or undefined if there is none. Asks again when the network or the store fails. */
export async function read(url: string): Promise<Buffer | undefined> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      if (response.status === 404) return undefined;
      throw new Error(`${response.status} ${url}`);
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

/** The dates of the folders, in order. */
export async function publicationDates(): Promise<string[]> {
  const dates: string[] = [];
  for (let next = ''; ;) {
    const query = new URLSearchParams({
      'list-type': '2',
      prefix: FOLDERS,
      delimiter: '/',
      ...(next && { 'continuation-token': next }),
    });
    const page = (await read(`${STORE}?${query}`))?.toString();
    if (!page) throw new Error(`No listing of ${STORE}`);
    for (const [, date] of page.matchAll(/<Prefix>iss-coords\/(\d{4}-\d\d-\d\d)\/<\/Prefix>/g)) dates.push(date!);
    next = /<NextContinuationToken>([^<]+)</.exec(page)?.[1] ?? '';
    if (!next) return dates.sort();
  }
}

export const trajectoryUrl = (date: string) => `${STORE}${FOLDERS}${date}/ISS_OEM/ISS.OEM_J2K_EPH.txt`;
export const sightingsUrl = (date: string, file: string) => `${STORE}${FOLDERS}${date}/ISS_sightings/${file}`;

/** As Promise.all(items.map(make)), a few at a time. */
export async function each<T, R>(items: readonly T[], make: (item: T) => Promise<R>, atOnce = 8): Promise<R[]> {
  const made: R[] = [];
  let next = 0;
  const work = async () => {
    for (let i = next++; i < items.length; i = next++) made[i] = await make(items[i]!);
  };
  await Promise.all(Array.from({ length: atOnce }, work));
  return made;
}
