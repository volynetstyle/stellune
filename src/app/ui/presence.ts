// The way around the app is there for whoever comes for it, and gone from the sky for whoever looks at that. It stays
// a few seconds when the sky opens, comes back to a pointer at the top edge, a tap or the keyboard, and does not leave
// while something it opens is open, whatever has opened it: what closes that is in the bar.
import { effect, peek, read } from 'reflex-quant';
import { onTap } from '../input/pointer.ts';
import { $ } from '../state/settings.ts';
import { opened } from '../state/shown.ts';

/** Milliseconds without a use for it. */
const LINGER = 3000;

export function presence(sky: HTMLElement) {
  const panel = $('panel'),
    bar = panel.querySelector<HTMLElement>('.skybar')!;
  const dialog = document.querySelector('dialog')!;
  let timer = 0,
    over = false;
  const focused = () => !!document.activeElement?.matches(':focus-visible') && bar.contains(document.activeElement);
  const inUse = () => over || peek(opened) !== undefined || dialog.open || focused();
  const wait = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!document.body.dataset.ready || inUse()) wait();
      else panel.dataset.quiet = '';
    }, LINGER);
  };
  const wake = () => {
    delete panel.dataset.quiet;
    wait();
  };

  // Only a hand that is not turning the sky looks for a button.
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      const at = !e.buttons && e.clientY < bar.offsetHeight;
      if (at && !over) wake();
      else if (over && !at) wait();
      over = at;
    },
    { passive: true },
  );
  document.documentElement.addEventListener('pointerleave', () => {
    if (over) wait();
    over = false;
  });
  bar.addEventListener('focusin', wake);

  onTap(sky, wake);
  // The settings also open by a key and by the clock.
  effect(() => {
    if (read(opened)) wake();
  });
  wait();
}
