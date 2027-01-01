import { keep } from '../storage.ts';
import { countVisit } from './measured.ts';
import { picture } from './picture.ts';

// This module runs once in a document. The router puts other pages into it (src/layouts/Atlas.astro): `mount` binds what a page
// has, at the start and after each change, and what listens on the document itself asks for what is there by then.

const byId = (id: string) => document.getElementById(id);
const root = document.documentElement;

// Scene URLs predating the static site still open the planetarium. Leave
// unrelated query parameters (campaigns, referrals) on the landing page.
// The dev server's check views (?geometry, ?bench) are scene keys there only.
const sceneKeys =
  't rate look az el fov lat lon h aod ozone terrain land milkyway refraction glare mesopic chromatic eye labels dut1 xp yp'
    .split(' ')
    .concat(import.meta.env.DEV ? ['geometry', 'bench'] : []);
const params = new URLSearchParams(location.search);
if (document.querySelector('.home') && sceneKeys.some((k) => params.has(k))) {
  // A redirect is not a page change to animate; the browser would abort the transition and report it.
  addEventListener('pageswap', (e) => e.viewTransition?.skipTransition());
  location.replace(import.meta.env.BASE_URL + 'sky/' + location.search + location.hash);
}

/** Runs a DOM change as a view transition: the compositor crossfades two
 * snapshots, and CSS styles the change by its type. */
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
function transition(type: string, update: () => void | Promise<void>) {
  // Older engines take only the callback; the type is added where it exists.
  if (motion.matches && document.startViewTransition && !document.hidden) {
    const transition = document.startViewTransition(update);
    transition.types?.add(type);
    // A transition skipped by a navigation or a newer one rejects `ready`; the change itself still happens.
    transition.ready.catch(() => {});
  } else void update();
}

function setNight(enabled: boolean) {
  root.classList.toggle('red', enabled);
  byId('night')!.setAttribute('aria-pressed', String(enabled));
}

// ---------------------------------------------------------------- the object on the home page

/** The one chosen last. Who comes back finds it there. */
let chosen: string | undefined;
let request = 0;
const choicesOf = (page: Document) => [...page.querySelectorAll<HTMLAnchorElement>('.choices a')];
const choices = () => choicesOf(document);
const current = () => choices().findIndex((a) => a.getAttribute('aria-current') === 'true');

/** Puts a featured object into the orbit of a page, be it the one on screen or one on its way there. */
function show(page: Document, index: number) {
  const all = choicesOf(page),
    a = all[index]!,
    orbit = page.querySelector<HTMLElement>('.orbit')!,
    caption = orbit.querySelector('a')!,
    img = orbit.querySelector('img')!,
    id = a.dataset.object!,
    name = a.getAttribute('aria-label')!;
  const { src, srcset } = picture(id);
  img.srcset = srcset;
  img.src = src;
  img.alt = name;
  orbit.dataset.object = id;
  orbit.style.setProperty('--object', 'obj-' + id);
  caption.setAttribute('href', a.getAttribute('href')!);
  caption.querySelector('span')!.firstChild!.textContent = name + ' ';
  caption.querySelector('small')!.textContent = a.dataset.type!;
  for (const item of all) item.setAttribute('aria-current', String(item === a));
  page.querySelector('.counter b')!.textContent = '0' + (index + 1);
  page.documentElement.style.setProperty('--slide', String(index));
  return img;
}

/** Resolves when the picture can be drawn at once, or when it is not worth waiting for any more. */
const decoded = (img: HTMLImageElement, most = 400) => {
  const ahead = new Image();
  ahead.sizes = img.sizes;
  ahead.srcset = img.srcset;
  ahead.src = img.getAttribute('src')!;
  return Promise.race([ahead.decode().catch(() => {}), new Promise<void>((done) => setTimeout(done, most))]);
};

// The next picture is decoded before the transition starts, so its snapshot
// holds the new object and the page keeps painting while it loads.
function select(index: number) {
  const all = choices(),
    img = document.querySelector<HTMLImageElement>('.orbit img');
  if (!img) return;
  const next = (index + all.length) % all.length,
    id = all[next]!.dataset.object!,
    ticket = ++request;
  chosen = id;
  const ahead = new Image();
  ahead.sizes = img.sizes;
  Object.assign(ahead, picture(id));
  void ahead
    .decode()
    .catch(() => {})
    .then(() => {
      // Meanwhile another may have been chosen, or the page left.
      if (ticket !== request || !img.isConnected) return;
      transition('carousel', () =>
        img.isConnected
          ? show(document, next)
              .decode()
              .catch(() => {})
          : undefined,
      );
    });
}

// ---------------------------------------------------------------- the page

const dialog = () => document.querySelector('dialog')!;
function search() {
  byId('menu')?.setAttribute('aria-expanded', 'false');
  dialog().showModal();
  dialog().querySelector('input')!.select();
}

function mount() {
  request++;
  setNight(root.classList.contains('red'));
  byId('night')!.onclick = () => {
    const active = !root.classList.contains('red');
    transition('night', () => setNight(active));
    keep('localStorage', 'stellune-red', active ? '1' : '0');
  };
  const menu = byId('menu');
  if (menu)
    menu.onclick = () => menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true'));

  const box = dialog(),
    input = box.querySelector('input')!,
    results = [...box.querySelectorAll('a')];
  byId('search')!.onclick = search;
  box.querySelector('button')!.onclick = () => box.close();
  box.onclick = (e) => {
    if (e.target === box) box.close();
  };
  input.oninput = () => {
    const q = input.value.trim().toLowerCase();
    for (const a of results) a.hidden = !(a.dataset.id + ' ' + a.textContent).toLowerCase().includes(q);
    box.querySelector('p')!.hidden = results.some((a) => !a.hidden);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      box.querySelector<HTMLElement>('.results :is(button, a):not([hidden])')?.click();
    }
  };

  choices().forEach(
    (a, i) =>
      (a.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        // The router leaves a click alone that has been taken.
        e.preventDefault();
        select(i);
      }),
  );
  document
    .querySelectorAll<HTMLButtonElement>('.step button')
    .forEach((b, i) => (b.onclick = () => select(current() + (i ? 1 : -1))));
}
mount();

document.addEventListener('keydown', (e) => {
  if (dialog().open || e.altKey || e.ctrlKey || e.metaKey || (e.target as Element).matches('input, select, textarea'))
    return;
  if (e.key === '/') {
    e.preventDefault();
    search();
  }
  if (e.key === 'Escape') byId('menu')?.setAttribute('aria-expanded', 'false');
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') select(current() + (e.key === 'ArrowLeft' ? -1 : 1));
});

// ---------------------------------------------------------------- from page to page

/** What the page needs to run. Another release has others, and two of them in one document would answer each click twice. */
const modules = (page: Document) =>
  [...page.querySelectorAll('script[type=module][src]')].map((script) => script.getAttribute('src')!);

/** Gives the picture that has just flown its own size. */
let settle: (() => Promise<void>) | undefined;

document.addEventListener('astro:before-preparation', (e) => {
  const load = e.loader;
  /** The object that the reader comes from flies, if the next page has it too. */
  const from =
    (e.sourceElement?.closest<HTMLElement>('.grid a, .caption') &&
      e.sourceElement.closest<HTMLElement>('[data-object]')?.dataset.object) ??
    document.querySelector<HTMLElement>('.detail, .orbit')?.dataset.object;
  e.loader = async () => {
    settle = undefined;
    await load();
    if (e.defaultPrevented || e.signal.aborted) return;
    const page = e.newDocument,
      here = new Set(modules(document));
    if (!modules(page).every((src) => here.has(src))) return e.preventDefault();

    page.documentElement.classList.toggle('red', root.classList.contains('red'));
    page.documentElement.dataset.arrived = '';
    const all = choicesOf(page),
      index = [from, chosen].map((id) => all.findIndex((a) => a.dataset.object === id)).find((i) => i >= 0);
    if (index) show(page, index);
    const img = page.querySelector<HTMLImageElement>(
      `.orbit img, .detail figure img, .grid [data-object="${from}"] img`,
    );
    if (!img) return;
    // It is in the next snapshot, so it cannot wait until somebody scrolls to it.
    img.loading = 'eager';
    // It is decoded before it is shown: no frame comes without it.
    img.decoding = 'sync';
    const id = img.closest<HTMLElement>('[data-object]')!.dataset.object,
      shown = document.querySelector<HTMLImageElement>(
        `.orbit[data-object="${id}"] img, .detail[data-object="${id}"] figure img, .grid [data-object="${id}"] img`,
      );
    if (!shown?.complete || !shown.naturalWidth) return decoded(img);
    // The reader has this picture before them, perhaps smaller. It flies as it is, at once, and its own size takes its place when
    // everything stands. As the one choice of a `srcset` it is laid out as wide as `sizes` says, whatever it measures itself.
    const own = img.srcset,
      stand = `${shown.currentSrc} 320w`,
      ready = decoded(img, 10_000);
    img.srcset = stand;
    settle = async () => {
      await ready;
      // Another object may have been chosen meanwhile.
      if (img.srcset === stand) img.srcset = own;
    };
  };
});
// The switch may have been pressed while the next page was on its way.
document.addEventListener('astro:before-swap', (e) => {
  e.newDocument.documentElement.classList.toggle('red', root.classList.contains('red'));
  const then = settle;
  settle = undefined;
  if (then) void e.viewTransition.finished.then(then, then);
});
document.addEventListener('astro:after-swap', mount);

// The dev server has no service worker: its files change under it.
if (import.meta.env.PROD) {
  const load = () => {
    void import('../pwa/client.ts').catch(() => {});
    countVisit();
  };
  if (document.readyState === 'complete') load();
  else addEventListener('load', load, { once: true });
}
