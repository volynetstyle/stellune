// What a file of data is, apart from where it lies. An asset is immutable content: its size and SHA-256 are known
// before it is read, from src/roots.ts for the files the app asks for by name, and from a manifest that is itself such
// a file for the star tiles and the ephemeris. Whoever reads an asset gets those bytes or an error. A transport only
// finds bytes; it is free to change (files, ranges of a pack, a copy on the device) and is never believed.

export interface Asset {
  /** Its name: today also its path under public/, which only the transport may rely on. */
  readonly id: string;
  readonly bytes: number;
  /** SHA-256 in hex, or at least its first 16 digits. */
  readonly sha256: string;
}

/** Finds the bytes of an asset. `fresh`: past every copy kept on the device, and in its place. */
export type Transport = (id: string, signal?: AbortSignal, priority?: number, fresh?: boolean) => Promise<ArrayBuffer>;
export type ReadAsset = (asset: Asset, signal?: AbortSignal, priority?: number) => Promise<ArrayBuffer>;

/** SHA-256 in hex. */
export async function digest(bytes: BufferSource) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

const matches = async ({ bytes: length, sha256 }: Asset, bytes: ArrayBuffer) =>
  bytes.byteLength === length && sha256.length >= 16 && (await digest(bytes)).startsWith(sha256);

/**
 * Reads through this transport and checks what comes. Bytes that differ may be a copy kept on the device, which would
 * be read again for good, so they are asked for once more, `fresh`.
 */
export const verified =
  (transport: Transport): ReadAsset =>
  async (asset, signal, priority) => {
    for (const fresh of [false, true]) {
      const bytes = await transport(asset.id, signal, priority, fresh);
      signal?.throwIfAborted();
      const good = await matches(asset, bytes);
      signal?.throwIfAborted();
      if (good) return bytes;
    }
    throw new Error(`${asset.id} failed its checksum`);
  };

export const parseJson = <T>(bytes: ArrayBuffer) => JSON.parse(new TextDecoder().decode(bytes)) as T;
