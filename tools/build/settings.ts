// What the site, its tests and its checks agree on about where it is served.

/** The one address of the site, wherever else a copy of it is served. */
export const address = new URL(process.env.STELLUNE_ORIGIN || 'https://stellune.pages.dev').origin + '/';
/** The path the site is served under (GitHub Pages: /<repository>/). */
export const base = process.env.STELLUNE_BASE ?? '/';

/** What src/site/measured.ts goes by. */
export const define = {
  'import.meta.env.STELLUNE_ADDRESS': JSON.stringify(address),
  'import.meta.env.STELLUNE_BEACON': JSON.stringify(process.env.STELLUNE_BEACON ?? ''),
};
export const assetsInclude = ['**/*.wgsl'];
