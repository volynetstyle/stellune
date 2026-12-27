// The way around the app is there for whoever comes for it, and gone from the sky for whoever looks at that. It stays
// a few seconds when the sky opens, comes back to a pointer at the top edge, a tap or the keyboard, and does not leave
// while something it opened is open.
import { TAP } from '../input/gesture.ts';
import { $ } from '../state/settings.ts';

/** Milliseconds without a use for it. */
const LINGER = 3000;

export function presence(sky: HTMLElement) {
  const panel = $('panel'),
    bar = panel.querySelector<HTMLElement>('.skybar')!;
  const scenes = panel.querySelector('details')!,
    dialog = document.querySelector('dialog')!,
    settings = $('settings');
  let timer = 0,
    over = false;
  const focused = () => !!document.activeElement?.matches(':focus-visible') && bar.contains(document.activeElement);
  const inUse = () => over || !settings.hidden || scenes.open || dialog.open || focused();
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

  let down: PointerEvent | undefined;
  sky.addEventListener('pointerdown', (e) => {
    down = e.isPrimary && e.button === 0 ? e : undefined;
  });
  sky.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > TAP) down = undefined;
  });
  sky.addEventListener('pointercancel', () => {
    down = undefined;
  });
  sky.addEventListener('pointerup', (e) => {
    if (down?.pointerId === e.pointerId) wake();
    down = undefined;
  });
  wait();
}
