// What an object is, from outside sources: compiled offline (tools/build-encyclopedia.mts) into one file that ships with
// the app and is read on the first card. Wikidata gives identity, description and discovery, Wikimedia Commons the
// picture's credit, JPL the physical parameters. Only the pictures themselves stay on Commons.
import { parseJson } from '../../asset.ts';
import { canonical } from '../../astro/designations.ts';
import { readAsset } from '../../network.ts';
import { root } from '../../roots.ts';
import type { Fact } from './observed.ts';

export interface Article {
  /** The Wikidata item: the key to every other outside source. */
  qid: string;
  summary?: string;
  /** Title in the English Wikipedia. */
  wikipedia?: string;
  discovery?: string;
  picture?: { file: string; author: string; licence: string };
  /** JPL: mean radius km, mass kg, equatorial gravity m/s², sidereal orbital period days. */
  physical?: { radius: number; mass: number; gravity: number; period?: number };
}
export interface Encyclopedia {
  retrieved: string;
  /** By the canonical key of the object's preferred name. */
  objects: Record<string, Article>;
}

let loading: Promise<Encyclopedia> | undefined;
/** The article about the object with this name. A failed request is tried again on the next card. */
export async function article(name: string): Promise<Article | undefined> {
  loading ??= readAsset(root('data/encyclopedia.json')).then(parseJson<Encyclopedia>);
  try {
    const { objects } = await loading,
      key = canonical(name);
    return Object.hasOwn(objects, key) ? objects[key] : undefined;
  } catch {
    loading = undefined;
    return undefined;
  }
}

const file = (name: string) => encodeURIComponent(name.replaceAll(' ', '_'));
export const pictureUrl = (name: string, width: number) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${file(name)}?width=${width}`;
export const picturePage = (name: string) => `https://commons.wikimedia.org/wiki/File:${file(name)}`;
export const wikipediaPage = (title: string) => `https://en.wikipedia.org/wiki/${file(title)}`;

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export function physicalFacts({ physical: p, discovery }: Article): Fact[] {
  const facts: Fact[] = [];
  if (p) {
    const exponent = Math.floor(Math.log10(p.mass));
    const power = [...String(exponent)].map((d) => SUPERSCRIPT[+d]).join('');
    facts.push(['Mean radius', p.radius.toLocaleString('en', { maximumFractionDigits: 0 }) + ' km']);
    facts.push(['Mass', `${(p.mass / 10 ** exponent).toFixed(3)} × 10${power} kg`]);
    facts.push(['Gravity', p.gravity.toFixed(p.gravity < 100 ? 2 : 0) + ' m/s²']);
    if (p.period)
      facts.push([
        'Orbital period',
        p.period < 1000 ? p.period.toFixed(1) + ' days' : (p.period / 365.25).toFixed(1) + ' years',
      ]);
  }
  if (discovery) facts.push(['Discovered', discovery]);
  return facts;
}
