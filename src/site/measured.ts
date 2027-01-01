// Whether this visit may be measured. Only at the site's own address (STELLUNE_ORIGIN): neither a copy elsewhere, nor a
// preview, nor a check sends anything. The reader can say no in the settings, or for every site in the browser.
import { keep, kept } from '../storage.ts';

const REFUSED = 'stellune-unmeasured';
/** Whether there is a choice at all. */
export const measurable = import.meta.env.PROD && location.origin + '/' === import.meta.env.STELLUNE_ADDRESS;
export const refused = () => kept('localStorage', REFUSED) === '1';
export const refuse = (no: boolean) => keep('localStorage', REFUSED, no ? '1' : null);
export const measured = () =>
  measurable && !refused() && !(navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl;

/** Cloudflare Web Analytics: pages, countries, browsers and how fast a page comes. It is told the address of the page and of
 *  the one before, so it is left out where either holds a scene, for a scene has a place in it. */
export function countVisit() {
  const token: unknown = import.meta.env.STELLUNE_BEACON;
  if (!token || !measured() || location.search || location.hash || document.referrer.includes('?')) return;
  const script = document.createElement('script');
  script.type = 'module';
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  // The pages of the atlas change in place, and each is counted. The planetarium may write a scene into its address, which is not
  // to be followed.
  script.dataset.cfBeacon = JSON.stringify({ token, spa: !document.getElementById('sky') });
  document.head.append(script);
}
