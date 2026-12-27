// The settings that belong to the device rather than the sky: sharing the scene, the screen, and the offline copy.
import type { Offline, PackId } from '../../pwa/packs.ts';
import { resume } from '../../pwa/resume.ts';
import { missing, offline, remove, save } from '../../pwa/store.ts';
import { sceneAddress } from '../state/link.ts';
import { $ } from '../state/settings.ts';

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(bytes < 9.95e6 ? 1 : 0) + ' MB';
const percent = (part: number, whole: number) => Math.floor((100 * part) / whole) + ' %';

function shareButton() {
  const button = $<HTMLButtonElement>('share'),
    name = button.textContent;
  button.onclick = async () => {
    const url = sceneAddress();
    try {
      // On a desktop the clipboard is more use than the share sheet.
      if (navigator.share && matchMedia('(pointer: coarse)').matches)
        return await navigator.share({ title: 'Stellune', url });
      await navigator.clipboard.writeText(url);
      button.textContent = 'Link copied';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
      button.textContent = 'Could not copy';
    }
    setTimeout(() => (button.textContent = name), 2000);
  };
}

function screenLock() {
  if (!('wakeLock' in navigator)) return;
  const box = $<HTMLInputElement>('awake');
  box.closest('label')!.hidden = false;
  let lock: WakeLockSentinel | undefined;
  const hold = async () => {
    if (!box.checked || document.hidden || (lock && !lock.released)) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      if (!box.checked) await lock.release();
    } catch {
      // Refused, as on a low battery.
      box.checked = false;
    }
  };
  box.onchange = () => void (box.checked ? hold() : lock?.release());
  // The browser releases the lock whenever the page is hidden.
  document.addEventListener('visibilitychange', () => void hold());
}

function offlinePacks() {
  if (!navigator.serviceWorker || !('caches' in globalThis)) return;
  const section = $('offline'),
    note = $('offlineNote'),
    settings = $('settings');
  const rows = [...section.querySelectorAll<HTMLElement>('[data-pack]')].map((row) => ({
    id: row.dataset.pack as PackId,
    detail: row.querySelector('small')!,
    button: row.querySelector('button')!,
    bar: row.querySelector('progress')!,
  }));
  let list: Offline | undefined,
    running: AbortController | undefined,
    problem = '';

  const refresh = async () => {
    const current = (list ??= await offline());
    const left = await Promise.all(rows.map(({ id }) => missing(current, current.packs[id].files)));
    const { usage } = (await navigator.storage?.estimate?.()) ?? {};
    if (running) return;
    rows.forEach(({ id, detail, button, bar }, i) => {
      const { bytes, files } = current.packs[id],
        here = files.length - left[i]!.length;
      detail.textContent =
        megabytes(bytes) + (here === files.length ? ' · saved' : here ? ` · ${percent(here, files.length)} saved` : '');
      button.textContent = here === files.length ? 'Remove' : 'Save';
      button.disabled = false;
      bar.hidden = true;
    });
    note.textContent = problem || (usage ? `Stellune uses ${megabytes(usage)} on this device.` : '');
    section.hidden = false;
  };

  const download = async (current: Offline, { id, detail, button, bar }: (typeof rows)[number], files: string[]) => {
    const { signal } = (running = new AbortController());
    const pack = current.packs[id],
      all = pack.files.length;
    for (const row of rows) row.button.disabled = row.button !== button;
    button.textContent = 'Stop';
    note.textContent = 'Keep this page open until it is done.';
    bar.max = all;
    bar.value = all - files.length;
    bar.hidden = false;
    try {
      // Ask the browser not to clear the copy when the disk fills up. It may refuse.
      await navigator.storage?.persist?.();
      const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
      if (quota - usage < (pack.bytes * files.length) / all) throw new DOMException('No room', 'QuotaExceededError');
      await save(current, files, signal, () => {
        bar.value++;
        detail.textContent = `${percent(bar.value, all)} of ${megabytes(pack.bytes)}`;
      });
    } catch (error) {
      if (!signal.aborted)
        problem =
          (error as Error).name === 'QuotaExceededError'
            ? 'There is not enough free space on this device.'
            : 'The connection was lost. What has arrived is kept. Save continues from there.';
    } finally {
      running = undefined;
    }
  };

  for (const row of rows)
    row.button.onclick = async () => {
      if (running) return running.abort();
      if (!list) return;
      problem = '';
      row.button.disabled = true;
      const pack = list.packs[row.id],
        files = await missing(list, pack.files);
      if (files.length) await download(list, row, files);
      else await remove(list, pack);
      await refresh();
    };

  // Counting the saved files takes a moment, so it waits until the panel opens.
  const opened = () => {
    if (!settings.hidden && !running) refresh().catch(() => {});
  };
  new MutationObserver(opened).observe(settings, { attributeFilter: ['hidden'] });
  opened();
}

/** iOS installs from its own share menu only, and tells the page nothing about it. */
function installHint() {
  const ios =
    /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('installHint').hidden = !ios || matchMedia('(display-mode: standalone)').matches;
}

export function deviceSettings() {
  shareButton();
  screenLock();
  installHint();
  // The dev server has no service worker, so there is no offline copy to manage.
  if (!import.meta.env.PROD) return;
  resume.address = () => sceneAddress(true);
  offlinePacks();
}
