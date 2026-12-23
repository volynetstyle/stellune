// What the build tells the service worker and the offline panel about the files (tools/build/pwa.ts).

/** A path prefix under the site's base, and the cache its files are kept in. The name changes with their content. */
export type Store = readonly [prefix: string, cache: string];

/** The files of one download, by path under the site's base. */
export interface Pack {
  readonly bytes: number;
  readonly files: readonly string[];
}
export type PackId = 'wide' | 'close' | 'places' | 'years';

/** offline.json. */
export interface Offline {
  readonly stores: readonly Store[];
  readonly packs: Record<PackId, Pack>;
}

/** What the service worker is built for: the shell by path, each file with its hash, and the stores. */
export interface Release {
  readonly base: string;
  readonly cache: string;
  readonly shell: Readonly<Record<string, string>>;
  readonly stores: readonly Store[];
}
