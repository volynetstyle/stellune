import { keep } from '../storage.ts';
import { countVisit } from './measured.ts';

const byId = (id: string) => document.getElementById(id);

// Scene URLs predating the static site still open the planetarium. Leave
// unrelated query parameters (campaigns, referrals) on the landing page.
// The dev server's check views (?geometry, ?bench) are scene keys there only.
const sceneKeys =
  't rate look az el fov lat lon h aod ozone terrain land milkyway refraction glare mesopic chromatic eye labels dut1 xp yp'
    .split(' ')
    .concat(import.meta.env.DEV ? ['geometry', 'bench'] : []);
const params = new URLSearchParams(location.search);
if (byId('sky')) {
  void import('../app/main.ts').catch(() => {
    const message = 'Could not load the planetarium. Reload to try again.';
    document.body.dataset.error = message;
    byId('status')!.textContent = message;
  });
} else if (document.querySelector('.home') && sceneKeys.some((k) => params.has(k))) {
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

const night = byId('night')!;
function setNight(enabled: boolean) {
  document.documentElement.classList.toggle('red', enabled);
  night.setAttribute('aria-pressed', String(enabled));
}
setNight(document.documentElement.classList.contains('red'));
night.onclick = () => {
  const active = !document.documentElement.classList.contains('red');
  transition('night', () => setNight(active));
  keep('localStorage', 'stellune-red', active ? '1' : '0');
};

const menu = byId('menu');
const dialog = document.querySelector('dialog')!;
const input = dialog.querySelector('input')!;
const results = [...dialog.querySelectorAll('a')];
function search() {
  menu?.setAttribute('aria-expanded', 'false');
  dialog.showModal();
  input.select();
}
byId('search')!.onclick = search;
dialog.querySelector('button')!.onclick = () => dialog.close();
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};
input.oninput = () => {
  const q = input.value.trim().toLowerCase();
  for (const a of results) a.hidden = !(a.dataset.id + ' ' + a.textContent).toLowerCase().includes(q);
  dialog.querySelector('p')!.hidden = results.some((a) => !a.hidden);
};
input.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    dialog.querySelector<HTMLElement>('.results :is(button, a):not([hidden])')?.click();
  }
};
if (menu)
  menu.onclick = () => menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true'));

const orbit = document.querySelector<HTMLElement>('.orbit');
const choices = [...document.querySelectorAll<HTMLAnchorElement>('.choices a')];
let current = 0;
let request = 0;
const picture = (id: string) => import.meta.env.BASE_URL + 'atlas/' + id + '.webp';
// The next picture is decoded before the transition starts, so its snapshot
// holds the new object and the page keeps painting while it loads.
function select(index: number) {
  if (!orbit) return;
  current = (index + choices.length) % choices.length;
  const shown = current;
  const ticket = ++request;
  const next = new Image();
  next.src = picture(choices[shown]!.dataset.object!);
  void next
    .decode()
    .catch(() => {})
    .then(() => {
      if (ticket === request) transition('carousel', () => show(shown));
    });
}
function show(index: number) {
  const a = choices[index]!;
  const caption = orbit!.querySelector('a')!;
  const img = orbit!.querySelector('img')!;
  const id = a.dataset.object!;
  img.src = picture(id);
  img.alt = a.ariaLabel!;
  orbit!.dataset.object = id;
  orbit!.style.setProperty('--object', 'obj-' + id);
  caption.href = a.href;
  caption.querySelector('span')!.firstChild!.textContent = img.alt + ' ';
  caption.querySelector('small')!.textContent = a.dataset.type!;
  choices.forEach((item) => item.setAttribute('aria-current', String(item === a)));
  document.querySelector('.counter b')!.textContent = '0' + (index + 1);
  document.documentElement.style.setProperty('--slide', String(index));
  return img.decode().catch(() => {});
}
choices.forEach(
  (a, i) =>
    (a.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      select(i);
    }),
);
document
  .querySelectorAll<HTMLButtonElement>('.step button')
  .forEach((b, i) => (b.onclick = () => select(current + (i ? 1 : -1))));
document.addEventListener('keydown', (e) => {
  if (dialog.open || e.altKey || e.ctrlKey || e.metaKey || (e.target as Element).matches('input, select, textarea'))
    return;
  if (e.key === '/') {
    e.preventDefault();
    search();
  }
  if (e.key === 'Escape') menu?.setAttribute('aria-expanded', 'false');
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') select(current + (e.key === 'ArrowLeft' ? -1 : 1));
});

// The dev server has no service worker: its files change under it.
if (import.meta.env.PROD) {
  const load = () => {
    void import('../pwa/client.ts').catch(() => {});
    countVisit();
  };
  if (document.readyState === 'complete') load();
  else addEventListener('load', load, { once: true });
}
