// The settings that belong to the device rather than the sky: sharing the scene, the screen, and the offline copy.
import { peek, read, set, signal, update } from 'reflex-quant';
import { latest } from 'quant-dom';
import type { Offline, PackId } from '../../pwa/packs.ts';
import { missing, offline, remove, save } from '../../pwa/store.ts';
import { measurable, refuse, refused } from '../../site/measured.ts';
import { sceneAddress } from '../state/link.ts';
import { opened } from '../state/shown.ts';
import { Toggle } from './toggle.tsx';

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(bytes < 9.95e6 ? 1 : 0) + ' MB';
const percent = (part: number, whole: number) => Math.floor((100 * part) / whole) + ' %';

function Share() {
  const name = 'Share this view',
    text = signal(name);
  const share = async () => {
    const url = sceneAddress();
    try {
      // On a desktop the clipboard is more use than the share sheet.
      if (navigator.share && matchMedia('(pointer: coarse)').matches)
        return await navigator.share({ title: 'Stellune', url });
      await navigator.clipboard.writeText(url);
      set(text, 'Link copied');
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
      set(text, 'Could not copy');
    }
    setTimeout(() => set(text, name), 2000);
  };
  return (
    <button id="share" type="button" title="A link to this view" onClick={() => void share()}>
      {read(text)}
    </button>
  );
}

function Awake() {
  if (!('wakeLock' in navigator)) return;
  const on = signal(false),
    visible = signal(!document.hidden);
  let lock: WakeLockSentinel | undefined;
  // The browser releases the lock whenever the page is hidden.
  document.addEventListener('visibilitychange', () => set(visible, !document.hidden));
  latest(
    () => {
      void lock?.release();
      lock = undefined;
      return read(on) && read(visible) ? navigator.wakeLock.request('screen') : undefined;
    },
    (held) => (lock = held),
    {
      late: (held) => void held.release(),
      // Refused, as on a low battery.
      fail: () => set(on, false),
    },
  );
  return <Toggle id="awake" label="Keep the screen on" checked={read(on)} onToggle={(wanted) => set(on, wanted)} />;
}

/** Only where anything is measured at all. */
function Measured() {
  if (!measurable) return;
  const on = signal(!refused());
  const choose = (yes: boolean) => {
    refuse(!yes);
    set(on, yes);
  };
  return <Toggle id="measured" label="Send anonymous measurements" checked={read(on)} onToggle={choose} />;
}

const PACKS: readonly [PackId, string][] = [
  ['wide', 'Wide sky, this decade and next'],
  ['close', 'Faint stars for close views'],
  ['places', 'More landscapes'],
  ['years', 'All years, 1900–2100'],
];

/** What the device holds: how many files of each pack, and the bytes of all. */
interface Kept {
  readonly list: Offline;
  readonly files: Readonly<Record<PackId, number>>;
  readonly usage?: number;
}
/** What this release ships, once it is read. */
let shipped: Offline | undefined;
async function count(): Promise<Kept> {
  const current = (shipped ??= await offline());
  const files = await Promise.all(
    PACKS.map(async ([id]) => {
      const all = current.packs[id].files;
      return [id, all.length - (await missing(current, all)).length] as const;
    }),
  );
  const { usage } = (await navigator.storage?.estimate?.()) ?? {};
  return { list: current, files: Object.fromEntries(files) as Record<PackId, number>, usage };
}

function OfflineCopy() {
  // The dev server has no service worker, so there is no offline copy to manage.
  if (!import.meta.env.PROD || !navigator.serviceWorker || !('caches' in globalThis)) return;
  const kept = signal<Kept | undefined>(undefined),
    /** The pack being saved, with what stops it, or removed. One at a time. */
    work = signal<{ id: PackId; stop?: AbortController } | undefined>(undefined),
    /** Files of it that are here. */
    done = signal(0),
    problem = signal('');

  // Counting the saved files takes a moment, so it waits until the panel opens.
  latest(
    () => (read(opened) === 'settings' && !peek(work) ? count().catch(() => undefined) : undefined),
    (found) => {
      if (found && !peek(work)) set(kept, found);
    },
  );

  const download = async (current: Offline, id: PackId, files: string[]) => {
    const stop = new AbortController(),
      { bytes, files: all } = current.packs[id];
    set(done, all.length - files.length);
    set(work, { id, stop });
    try {
      // Ask the browser not to clear the copy when the disk fills up. It may refuse.
      await navigator.storage?.persist?.();
      const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
      if (quota - usage < (bytes * files.length) / all.length) throw new DOMException('No room', 'QuotaExceededError');
      await save(current, files, stop.signal, () => update(done, (n) => n + 1));
    } catch (error) {
      if (!stop.signal.aborted)
        set(
          problem,
          (error as Error).name === 'QuotaExceededError'
            ? 'There is not enough free space on this device.'
            : 'The connection was lost. What has arrived is kept. Save continues from there.',
        );
    }
  };
  const act = async (id: PackId) => {
    const running = peek(work);
    if (running) return running.stop?.abort();
    const { list } = peek(kept)!;
    set(problem, '');
    set(work, { id });
    try {
      const pack = list.packs[id],
        files = await missing(list, pack.files);
      if (files.length) await download(list, id, files);
      else await remove(list, pack);
      set(kept, await count());
    } finally {
      set(work, undefined);
    }
  };

  const Pack = ({ id, name }: { id: PackId; name: string }) => {
    const pack = () => read(kept)?.list.packs[id];
    const all = () => pack()?.files.length ?? 0,
      here = () => read(kept)?.files[id] ?? 0,
      size = () => megabytes(pack()?.bytes ?? 0);
    const saving = () => read(work)?.id === id && !!read(work)!.stop;
    const detail = () => {
      if (saving()) return `${percent(read(done), all())} of ${size()}`;
      return size() + (here() === all() ? ' · saved' : here() ? ` · ${percent(here(), all())} saved` : '');
    };
    return (
      <div class="pack" data-pack={id}>
        <b>{name}</b>
        <small>{detail()}</small>
        <button type="button" disabled={!!read(work) && !saving()} onClick={() => void act(id)}>
          {saving() ? 'Stop' : here() === all() ? 'Remove' : 'Save'}
        </button>
        <progress aria-label={name} hidden={!saving()} max={all()} value={saving() ? read(done) : 0} />
      </div>
    );
  };
  const note = () => {
    if (read(work)?.stop) return 'Keep this page open until it is done.';
    const usage = read(kept)?.usage;
    return read(problem) || (usage ? `Stellune uses ${megabytes(usage)} on this device.` : '');
  };
  return (
    <section id="offline" hidden={!read(kept)}>
      <h2>Save for offline</h2>
      {PACKS.map(([id, name]) => (
        <Pack id={id} name={name} />
      ))}
      <p id="offlineNote" class="credit" role="status">
        {note()}
      </p>
    </section>
  );
}

/** iOS installs from its own share menu only, and tells the page nothing about it. */
const installsByHand = () =>
  (/iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
  !matchMedia('(display-mode: standalone)').matches;

/** The install button is run by src/pwa/client.ts, like those of the static pages. */
export const Device = () => (
  <>
    <section id="device">
      <h2>This device</h2>
      <div class="row">
        <Share />
        <button data-install="" type="button" hidden={!('stelluneInstall' in window)}>
          Install app
        </button>
      </div>
      <p id="installHint" class="credit" hidden={!installsByHand()}>
        To install Stellune, open the share menu and choose “Add to Home Screen”.
      </p>
      <div class="toggles">
        <Awake />
        <Measured />
      </div>
    </section>
    <OfflineCopy />
  </>
);
