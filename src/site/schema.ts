// What a page says of itself to those who find it (src/layouts/Document.astro).
import { address } from '../../tools/build/settings.ts';

export interface Page {
  title: string;
  /** In the path above the pages below it, where the title is too long. */
  name?: string;
  description: string;
  /** The object of the atlas that stands for it in a link. */
  image?: string;
  /** The pages above it but the first: their names and addresses. */
  above?: readonly (readonly [name: string, path: string])[];
  /** What a host answers with where there is nothing. It is not to be found. */
  missing?: boolean;
}

/** The planetarium in a line: the description of its page, and of the application. */
export const SKY =
  'An interactive map of the night sky for your place and time. Find planets, stars and constellations, go to any date from 1900 to 2100. Free, in the browser.';
export const APP = {
  '@type': 'WebApplication',
  '@id': address + '#app',
  name: 'Stellune',
  url: address + 'sky/',
  description: SKY,
  applicationCategory: 'EducationalApplication',
  operatingSystem: 'Any',
  browserRequirements: 'Requires JavaScript and WebGPU',
  inLanguage: 'en',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
  image: address + 'icons/512.png',
  screenshot: address + 'icons/wide.webp',
};
export const SITE = { '@type': 'WebSite', '@id': address + '#site', name: 'Stellune', url: address, inLanguage: 'en' };
