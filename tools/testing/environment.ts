export interface TestEnvironment {
  baseURL: string;
  external: boolean;
}

export function resolveTestEnvironment(): TestEnvironment {
  const externalURL = process.env.STELLUNE_TEST_URL;
  const baseURL = externalURL ?? 'http://127.0.0.1:5173';
  const url = new URL(baseURL);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('STELLUNE_TEST_URL must be an HTTP(S) URL.');
  }
  return { baseURL: url.href, external: !!externalURL };
}
