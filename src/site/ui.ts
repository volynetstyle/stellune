const byId = (id: string) => document.getElementById(id);

// Scene URLs predating the static site still open the planetarium. Leave
// unrelated query parameters (campaigns, referrals) on the landing page.
const sceneKeys = 't rate look az el fov lat lon h aod ozone terrain land milkyway refraction glare mesopic chromatic eye labels dut1 xp yp geometry bench'.split(' ');
const params = new URLSearchParams(location.search);
if (byId('sky')) {
  void import('../app/main.ts').catch(() => {
    const message = 'Could not load the planetarium. Reload to try again.';
    document.body.dataset.error = message;
    byId('status')!.textContent = message;
  });
} else if (document.querySelector('.home') && sceneKeys.some(k => params.has(k))) {
  location.replace(import.meta.env.BASE_URL + 'sky/' + location.search + location.hash);
}

const night = byId('night')!;
function setNight(enabled: boolean) {
  document.documentElement.classList.toggle('red', enabled);
  night.setAttribute('aria-pressed', String(enabled));
}
setNight(document.documentElement.classList.contains('red'));
night.onclick = () => {
  const active = !document.documentElement.classList.contains('red');
  setNight(active);
  try { localStorage.setItem('stellune-red', active ? '1' : '0'); } catch { /* Session only. */ }
};

const menu = byId('menu');
const dialog = document.querySelector('dialog')!;
const input = dialog.querySelector('input')!;
const results = [...dialog.querySelectorAll('a')];
function search() {
  menu?.setAttribute('aria-expanded', 'false');
  dialog.showModal();
  input.focus();
  input.select();
}
byId('search')!.onclick = search;
dialog.querySelector('button')!.onclick = () => dialog.close();
dialog.onclick = (e) => { if (e.target === dialog) dialog.close(); };
input.oninput = () => {
  const q = input.value.trim().toLowerCase();
  for (const a of results) a.hidden = !(a.dataset.id + ' ' + a.textContent).toLowerCase().includes(q);
  dialog.querySelector('p')!.hidden = results.some(a => !a.hidden);
};
input.onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    dialog.querySelector<HTMLElement>('.results :is(button, a):not([hidden])')?.click();
  }
};
if (menu) menu.onclick = () => menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true'));

const orbit = document.querySelector<HTMLElement>('.orbit');
const choices = [...document.querySelectorAll<HTMLAnchorElement>('.choices a')];
let current = 0;
function select(index: number) {
  if (!orbit) return;
  current = (index + choices.length) % choices.length;
  const a = choices[current]!;
  const caption = orbit.querySelector('a')!;
  const img = orbit.querySelector('img')!;
  const id = a.dataset.object!;
  img.src = import.meta.env.BASE_URL + 'atlas/' + id + '.webp';
  img.alt = a.ariaLabel!;
  orbit.dataset.object = id;
  caption.href = a.href;
  caption.querySelector('span')!.firstChild!.textContent = img.alt + ' ';
  caption.querySelector('small')!.textContent = a.dataset.type!;
  choices.forEach(item => item.setAttribute('aria-current', String(item === a)));
  document.querySelector('.counter b')!.textContent = '0' + (current + 1);
  document.documentElement.style.setProperty('--slide', String(current));
}
choices.forEach((a, i) => a.onclick = e => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  select(i);
});
document.querySelectorAll<HTMLButtonElement>('.step button').forEach((b, i) => b.onclick = () => select(current + (i ? 1 : -1)));
document.addEventListener('keydown', e => {
  if (dialog.open || e.altKey || e.ctrlKey || e.metaKey || (e.target as Element).matches('input, select, textarea')) return;
  if (e.key === '/') { e.preventDefault(); search(); }
  if (e.key === 'Escape') menu?.setAttribute('aria-expanded', 'false');
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') select(current + (e.key === 'ArrowLeft' ? -1 : 1));
});
