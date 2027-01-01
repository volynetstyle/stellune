/** An address of the site, written from its root, under the path that the site is served at. */
export const at = (path: string) => import.meta.env.BASE_URL + path.slice(1);

/** The pages of the router (src/layouts/Atlas.astro) change one into another. To the planetarium and to files the browser goes
 *  by itself: the planetarium has a graphics processor, a policy and a state of its own. */
export const apart = (path: string) => /^\/(sky|data)\//.test(path);
