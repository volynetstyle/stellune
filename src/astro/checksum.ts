// Data is read by what its manifest says it is. A file of the right length can still hold the wrong stars.

async function sha256Hex(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The bytes of a file whose SHA-256 begins with `sha256`. A copy that differs may be one kept on the device, which
 * would be read again for good, so the file is read once more with `fresh`: past every cache, and kept in its place.
 */
export async function readChecked(
  name: string,
  sha256: string,
  read: (fresh: boolean) => Promise<ArrayBuffer>,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  for (const fresh of [false, true]) {
    const bytes = await read(fresh);
    signal.throwIfAborted();
    const sum = await sha256Hex(bytes);
    signal.throwIfAborted();
    if (sha256 && sum.startsWith(sha256)) return bytes;
  }
  throw new Error(`${name} failed its checksum`);
}
