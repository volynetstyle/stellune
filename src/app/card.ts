// The lower part of an object's card: first what Stellune sees now, then what the object is.
import { objectName, type Catalog, type ObjectId } from '../astro/catalog.ts';
import type { Sky } from '../astro/sky.ts';
import type { Place } from '../render/state.ts';
import { article, physicalFacts, picturePage, pictureUrl, wikipediaPage, type Article } from './encyclopedia.ts';
import { airFact, bodyFacts, type Fact } from './observed.ts';

function link(href: string, text: string) {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noreferrer';
  a.textContent = text;
  return a;
}

/** Writes the facts into the list, touching only what changed. */
function write(list: HTMLDListElement, facts: Fact[]) {
  while (list.childElementCount > 2 * facts.length) list.lastElementChild!.remove();
  while (list.childElementCount < 2 * facts.length) list.append(document.createElement('dt'), document.createElement('dd'));
  facts.forEach((fact, i) => fact.forEach((text, k) => {
    const cell = list.children[2 * i + k]!;
    if (cell.textContent !== text) cell.textContent = text;
  }));
  list.hidden = !facts.length;
}

export class Card {
  private readonly now = document.createElement('dl');
  private readonly about = document.createElement('section');
  private target?: ObjectId;
  private air: { key: string; site?: Place['site']; atmosphere?: Place['atmosphere']; fact?: Fact } = { key: '' };

  constructor(private readonly catalog: Catalog, info: HTMLElement) {
    this.now.ariaLabel = 'Seen now';
    this.about.ariaLabel = 'About';
    this.now.hidden = this.about.hidden = true;
    info.append(this.now, this.about);
  }

  show(target: ObjectId) {
    // The same object again, unless its article did not arrive.
    if (this.target === target && !this.about.hidden) return;
    this.target = target;
    this.now.hidden = this.about.hidden = true;
    void article(objectName(this.catalog, target)).then((a) => {
      if (a && this.target === target) this.describe(a);
    });
  }

  /** `elevation`: apparent, radians; `visible`: above the visible horizon. */
  update(sky: Sky, place: Place, elevation: number, visible: boolean) {
    if (this.target === undefined) return;
    const facts = bodyFacts(this.catalog, this.target, sky);
    if (visible) {
      // The beam is integrated again only when the elevation has moved by 10⁻⁴ rad or the air has changed.
      const key = elevation.toFixed(4), { site, atmosphere } = place;
      if (this.air.key !== key || this.air.site !== site || this.air.atmosphere !== atmosphere)
        this.air = { key, site, atmosphere, fact: airFact(place, elevation) };
      if (this.air.fact) facts.push(this.air.fact);
    }
    write(this.now, facts);
  }

  private describe(a: Article) {
    const parts: HTMLElement[] = [];
    if (a.picture) {
      const { file, author, licence } = a.picture;
      const figure = document.createElement('figure'), image = new Image(), caption = document.createElement('figcaption');
      image.alt = '';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      // Offline, the card does without its picture.
      image.onerror = () => figure.remove();
      image.src = pictureUrl(file, 500);
      caption.append(link(picturePage(file), `${author} · ${licence}`));
      figure.append(image, caption);
      parts.push(figure);
    }
    if (a.summary) {
      const summary = document.createElement('p');
      summary.textContent = a.summary;
      parts.push(summary);
    }
    const facts = document.createElement('dl');
    write(facts, physicalFacts(a));
    const sources = document.createElement('p');
    sources.className = 'credit';
    if (a.wikipedia) sources.append(link(wikipediaPage(a.wikipedia), 'Wikipedia'), ' · ');
    sources.append(link('https://www.wikidata.org/wiki/' + a.qid, 'Wikidata'));
    if (a.physical) sources.append(' · Physical data: JPL');
    parts.push(facts, sources);
    this.about.replaceChildren(...parts);
    this.about.hidden = false;
  }
}
