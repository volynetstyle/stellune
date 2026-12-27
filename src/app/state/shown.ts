// What the panels show besides the settings (src/app/state/settings.ts). The app writes here; the components (src/app/ui/*.tsx)
// read. Values are the texts themselves where a frame writes them, so an unchanged text ends at its signal.
import { effect, read, set, signal, peek } from 'reflex-quant';
import type { Layer } from '../../astro/catalog-format.ts';
import { explore } from './settings.ts';

/** The line in the middle of the sky: loading, then errors. */
export const message = signal('');
/** Whether the planetarium could not start. */
export const failed = signal(false);
/** What opens the sky again after the GPU was lost for good; undefined while that is not needed. */
export const reopen = signal<(() => void) | undefined>(undefined);
/** What is known of the losses, for the reader to copy; undefined while there is nothing to open again. */
export const lossReport = signal<string | undefined>(undefined);
export const landscapeCredit = signal('');
export const catalogueNote = signal('');
/** Whether the view shows a star's made-up surface. */
export const reconstructed = signal(false);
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
export const askReadings = () => set(readingsAsked, peek(readingsAsked) + 1);

/** The settings and the list of scenes: one at a time. */
export const opened = signal<'settings' | 'scenes' | undefined>(explore ? 'scenes' : undefined);
export const open = (panel?: 'settings' | 'scenes') => set(opened, panel);
export const close = (panel: 'settings' | 'scenes') => {
  if (peek(opened) === panel) set(opened, undefined);
};
effect(() => {
  if (read(opened) === 'settings') askReadings();
});

const CAMERA_USED = 'stellune-camera-used';
const usedBefore = () => {
  try {
    return localStorage.getItem(CAMERA_USED) === '1';
  } catch {
    return false;
  }
};
/** Whether the reader has moved the camera, now or on an earlier visit: the hint is for those who have not. */
export const cameraUsed = signal(usedBefore());
export function useCamera() {
  if (peek(cameraUsed)) return;
  set(cameraUsed, true);
  try {
    localStorage.setItem(CAMERA_USED, '1');
  } catch {
    /* Session only. */
  }
}
