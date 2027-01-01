// The search dialog of the planetarium: the page's dialog (src/pages/sky.astro, src/site/ui.ts) with rows from the catalogue.
import { peek, read, set, signal } from 'reflex-quant';
import { insert } from 'quant-dom';
import {
  ensure,
  loadNumbers,
  objectName,
  objectType,
  resolve,
  search,
  type Catalog,
  type ObjectId,
} from '../../astro/catalog.ts';
import { canonical, gaiaSourceId } from '../../astro/designations.ts';
import type { Finder } from '../objects/finder.ts';
import { lastWish } from '../objects/lastWish.ts';
import { latest } from '../../jsx/rxcore.ts';

const ROWS = 6;
/** So long a number stands before it is looked for, ms. */
const TYPING = 400;
const MISSED = 'This object could not be loaded. Try again.',
  SOUGHT = 'Looking for this star…';

export function mountSearch(catalog: Catalog, finder: Finder) {
  const dialog = document.querySelector('dialog')!;
  const input = dialog.querySelector('input')!,
    results = dialog.querySelector('.results')!,
    nothing = results.querySelector('p')!,
    none = nothing.textContent;
  const matches = signal<readonly ObjectId[]>([]);

  const choose = (id: ObjectId) => {
    dialog.close();
    finder.select(id);
  };
  const wish = lastWish(() => {
    say(MISSED);
  });
  const say = (text: string) => {
    nothing.textContent = text;
    nothing.hidden = false;
  };
  // Who closes the search has let go of it. The event comes later than that: until then `open` says it.
  dialog.addEventListener('close', () => {
    wish();
    set(typed, '');
  });
  /** Selects a row once what it needs is fetched, unless the rows have changed meanwhile. */
  const pick = (id: ObjectId, row: number) =>
    wish(async () => {
      await ensure(catalog, id);
      return () => {
        if (dialog.open && peek(matches)[row] === id) choose(id);
      };
    });

  const Row = (props: { index: number }) => {
    const id = () => read(matches)[props.index];
    const text = (of: (c: Catalog, id: ObjectId) => string) => {
      const match = id();
      return match === undefined ? '' : of(catalog, match);
    };
    return (
      <button type="button" hidden={id() === undefined} onClick={() => pick(id()!, props.index)}>
        {text(objectName)}
        <small>{text((c, match) => 'Track · ' + objectType(c, match))}</small>
      </button>
    );
  };
  insert(
    results,
    <div>
      {Array.from({ length: ROWS }, (_, i) => (
        <Row index={i} />
      ))}
    </div>,
    results.firstChild,
  );

  const show = (found: ObjectId[]) => {
    set(matches, found);
    nothing.textContent = none;
    // The page's own filter (ui.ts) knows only its links.
    if (found.length) nothing.hidden = true;
  };
  /** The number of a Gaia source, which is found by fetching what holds it: tiles of the survey, or a page of ESA's archive. Every
   *  number on the way to it is one of a source as well, elsewhere in the sky: only the one that stands is looked for. */
  const typed = signal('');
  latest(
    (signal) => {
      const text = read(typed);
      if (!text) return;
      return new Promise((resolve) => setTimeout(resolve, TYPING)).then(async () => {
        signal.throwIfAborted();
        return { text, id: await resolve(catalog, text, signal) };
      });
    },
    ({ text, id }) => {
      if (input.value !== text) return;
      const others = search(catalog, text, ROWS).filter((x) => x !== id);
      show(id === undefined ? others : [id, ...others.slice(0, ROWS - 1)]);
    },
    { fail: () => say(MISSED) },
  );
  function filter() {
    const text = input.value,
      source = gaiaSourceId(canonical(text)),
      found = search(catalog, text, ROWS),
      sought = source !== undefined && catalog.survey.findResident(source) === undefined;
    show(found);
    if (sought && !found.length) say(SOUGHT);
    set(typed, sought ? text : '');
  }
  // Scroll before either the atlas or the sky changes the results. Scrolling
  // after the rows change forces a synchronous layout on every keystroke.
  input.addEventListener('beforeinput', () => {
    results.scrollTop = 0;
  });
  // The HIP, HD and HR numbers are searched once they arrive.
  input.addEventListener('focus', () => {
    void loadNumbers(catalog).then(filter, filter);
  });
  // Enter selects the object with that designation in any catalogue, loading what is needed, before the first row.
  input.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const text = input.value;
      wish(async () => {
        const id = await resolve(catalog, text);
        return () => {
          if (!dialog.open || input.value !== text) return;
          if (id !== undefined) choose(id);
          else results.querySelector<HTMLElement>(':is(button,a):not([hidden])')?.click();
        };
      });
    },
    true,
  );
  input.addEventListener('input', filter);
  document.getElementById('search')!.addEventListener('click', filter);
}
