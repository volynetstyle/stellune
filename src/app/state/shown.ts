// What the panels show besides the settings (src/app/state/settings.ts). The app writes here; the components (src/app/ui/*.tsx)
// read. Values are the texts themselves where a frame writes them, so an unchanged text ends at its signal.
import { effect, read, set, signal, peek, update } from 'reflex-quant';
import type { Layer, ObjectId } from '../../astro/catalog-format.ts';
import { keep, kept } from '../../storage.ts';
import type { Finder } from '../objects/finder.ts';

/** The line in the middle of the sky: loading, then errors. */
export const message = signal('');
/** Whether the planetarium could not start. */
export const failed = signal(false);
/** What opens the sky again after the GPU was lost for good; undefined while that is not needed. */
export const reopen = signal<(() => void) | undefined>(undefined);
/** What is known of the losses, for the reader to copy; undefined while there is nothing to open again. */
export const lossReport = signal<string | undefined>(undefined);
export const landscapeCredit = signal('');
/** What real air is made of (src/app/runtime/liveAir.ts). */
export const airNote = signal('');
export const catalogueNote = signal('');
/** Whether the view shows a star's made-up surface. */
export const reconstructed = signal(false);
/** The tracked object. */
export const selected = signal<ObjectId | undefined>(undefined);
/** Whether the path of the chosen space station is drawn over the sky: a button of its card. */
export const pathShown = signal(false);
/** What finds and follows it. Undefined until the sky has objects. */
export const finder = signal<Finder | undefined>(undefined);
/** The atlas layers switched on. */
export const layers = signal<ReadonlySet<Layer>>(new Set());

export interface Readings {
  sun: string;
  moon: string;
  disc: string;
  view: string;
  adapted: string;
  vision: string;
}
export const readings = signal<Readings>({ sun: '', moon: '', disc: '', view: '', adapted: '—', vision: '—' });
/** Grows when the diagnostics are wanted at once rather than at their next turn. */
export const readingsAsked = signal(0);
export const askReadings = () => update(readingsAsked, (n) => n + 1);

/** Whether a hand or the keyboard is on the tape of time (src/app/timeline/tape.ts). */
export const tapeHeld = signal(false);

/** The settings and the list of scenes: one at a time. */
export const opened = signal<'settings' | 'scenes' | undefined>(undefined);
export const open = (panel?: 'settings' | 'scenes') => set(opened, panel);
export const close = (panel: 'settings' | 'scenes') => {
  if (peek(opened) === panel) set(opened, undefined);
};
export const toggle = (panel: 'settings' | 'scenes') => open(peek(opened) === panel ? undefined : panel);
effect(() => {
  if (read(opened) === 'settings') askReadings();
});

const CAMERA_USED = 'stellune-camera-used';
/** Whether the reader has moved the camera, now or on an earlier visit: the hint is for those who have not. */
export const cameraUsed = signal(kept('localStorage', CAMERA_USED) === '1');
export function useCamera() {
  if (peek(cameraUsed)) return;
  set(cameraUsed, true);
  keep('localStorage', CAMERA_USED, '1');
}
