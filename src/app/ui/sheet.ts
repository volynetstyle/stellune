// What moves under a finger on a phone: the card, which is a sheet, and the time bar below it.
//
// The card stands on one line of three places: open, folded to its heading, gone. A finger moves it along that line and it
// comes to rest at one of them, so that every place is left the way it was reached. The time bar is shown or hidden,
// by the handle between the two. It hides only for a card, and at first by itself: the card that comes pushes it out below, in one
// movement. Without a card, or with a panel in its place, the bar is back by itself, and never lost.
//
// Only transforms, clips and opacity change on the way. The layout changes once, where nobody sees it.
import { peek, read, set, type Signal } from 'reflex-quant';
import { effect, onCleanup } from '../../jsx/rxcore.ts';
import { opened, selected, tapeHeld } from '../state/shown.ts';
import { band, hides, rest, type Place } from './snap.ts';

/** A finger that has gone less is tapping, CSS pixels. */
const SLOP = 8;
/** A finger that has rested this long before it leaves throws nothing, ms. */
const RESTED = 80;

interface Pull {
  /** Whether the finger that came down here may move it. */
  takes: (e: PointerEvent) => boolean;
  begin: () => void;
  /** `way`: from where it began, down is positive. */
  move: (way: number) => void;
  end: (speed: number) => void;
  cancel: () => void;
}
/** Tells what one finger does along the vertical. A tap stays a click, and a drag ends in none. */
function pull(el: HTMLElement, { takes, begin, move, end, cancel }: Pull) {
  let finger: number | undefined,
    from = 0,
    held = false,
    last = 0,
    lastAt = 0,
    speed = 0,
    dragged = false;
  el.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    dragged = false;
    if (e.button || !takes(e)) return;
    finger = e.pointerId;
    from = last = e.clientY;
    lastAt = e.timeStamp;
    speed = 0;
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== finger) return;
    if (!held) {
      const way = e.clientY - from;
      if (Math.abs(way) < SLOP) return;
      // It moves from here on, without a jump.
      from += Math.sign(way) * SLOP;
      held = true;
      el.setPointerCapture(finger);
      begin();
    }
    const dt = e.timeStamp - lastAt;
    if (dt > 0) {
      speed += (1 - Math.exp(-dt / 40)) * ((e.clientY - last) / dt - speed);
      last = e.clientY;
      lastAt = e.timeStamp;
    }
    move(e.clientY - from);
  });
  const leaves = (e: PointerEvent, done: () => void) => {
    if (e.pointerId !== finger) return;
    finger = undefined;
    if (!held) return;
    held = false;
    done();
  };
  el.addEventListener('pointerup', (e) =>
    leaves(e, () => {
      dragged = true;
      end(e.timeStamp - lastAt > RESTED ? 0 : speed);
    }),
  );
  el.addEventListener('pointercancel', (e) => leaves(e, cancel));
  el.addEventListener(
    'click',
    (e) => {
      // A click of the keyboard has no detail.
      if (dragged && e.detail) {
        e.stopPropagation();
        e.preventDefault();
      }
      dragged = false;
    },
    true,
  );
}

/** Makes a sheet of the card on a small screen (card.css); on others it is only open or not, which nothing shows.
 *  Returns what the button in its grip does. */
export function sheet(open: Signal<boolean>, leave: () => void) {
  const small = matchMedia('(max-width: 650px), (max-height: 500px)'),
    calm = matchMedia('(prefers-reduced-motion: reduce)');
  let card: HTMLElement | undefined,
    /** From open to folded, and where it is, CSS pixels. */
    fold = 0,
    at = 0,
    from = 0,
    moving: Animation | undefined,
    /** From the finger that takes it until it has come to rest. */
    held = false,
    /** What the card says changes with the object, and arrives in parts: the card grows to it. Its height at rest, and the
     *  window it had that in. */
    growing: Animation | undefined,
    height: number | undefined,
    room = '';
  // Before the frame is painted, so that no frame has the new height at once.
  const sizes = new ResizeObserver(() => grow());

  const lay = (is: boolean) => card!.classList.toggle('open', is);
  /** The card is laid out open all the time that it moves: what is under its lower edge is cut off. */
  const look = (to: number) => ({
    transform: `translateY(${to}px)`,
    clipPath: `inset(0 0 ${Math.max(0, Math.min(to, fold))}px 0 round 14px)`,
    opacity: String(to > fold ? Math.max(0, 1 - (to - fold) / 200) : 1),
  });
  const place = (to: number) => Object.assign(card!.style, look((at = to)));
  const hold = (is: boolean) => (card!.style.transition = is ? 'none' : '');
  const settle = (is: boolean) => {
    moving = undefined;
    held = false;
    hold(false);
    Object.assign(card!.style, { transform: '', clipPath: '', opacity: '' });
    lay(is);
    set(open, is);
    measure();
  };
  const measure = () => {
    // Nothing of a card that is not there.
    height = card!.hidden ? undefined : card!.offsetHeight || undefined;
    room = `${innerWidth} ${innerHeight}`;
  };
  const grow = () => {
    if (growing || held) return;
    const before = height,
      same = room === `${innerWidth} ${innerHeight}`;
    measure();
    const now = height;
    // Another window lays all of it out anew.
    if (!before || !now || before === now || !same || calm.matches) return;
    // With a scroll bar at the end it has one all the way, or the lines would break anew.
    const overflow = card!.scrollHeight > card!.clientHeight ? 'auto' : 'hidden';
    // Its own steps are no news.
    sizes.unobserve(card!);
    const run = (growing = card!.animate(
      [
        { height: `${before}px`, overflow },
        { height: `${now}px`, overflow },
      ],
      { duration: 200, easing: 'cubic-bezier(0.25, 0.8, 0.25, 1)' },
    ));
    run.onfinish = run.oncancel = () => {
      growing = undefined;
      // It may have changed again meanwhile: from here it goes on to that.
      height = now;
      sizes.observe(card!);
    };
  };
  const stopGrowing = () => {
    if (!growing) return;
    growing.onfinish = growing.oncancel = null;
    growing.cancel();
    growing = undefined;
    sizes.observe(card!);
  };
  const begin = () => {
    stopGrowing();
    hold(true);
    held = true;
    if (moving) {
      // Caught on its way.
      at = new DOMMatrix(getComputedStyle(card!).transform).m42;
      moving.cancel();
      moving = undefined;
    } else {
      const { scrollTop } = card!;
      lay(false);
      const heading = card!.offsetHeight;
      lay(true);
      fold = card!.offsetHeight - heading;
      card!.scrollTop = scrollTop;
      at = peek(open) ? 0 : fold;
    }
    from = at;
    place(at);
  };
  const go = (to: Place) => {
    if (to === 'gone') {
      // On down, the way that it was thrown, while the time bar comes up. The next card takes this back.
      hold(false);
      card!.style.opacity = '';
      if (!calm.matches)
        moving = card!.animate([look(at), { ...look(at + 160), opacity: '0' }], {
          duration: 220,
          easing: 'ease-out',
          fill: 'forwards',
        });
      return leave();
    }
    const is = to === 'open';
    if (calm.matches) return settle(is);
    // Where it goes is what it is: another tap on its way sends it back.
    set(open, is);
    // The heading is at the top again when the rest is gone.
    if (!is) card!.scrollTo({ top: 0, behavior: 'smooth' });
    const end = is ? 0 : fold,
      way = Math.abs(end - at);
    const run = (moving = card!.animate([look(at), look(end)], {
      duration: Math.min(420, 220 + 0.4 * way),
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      fill: 'forwards',
    }));
    run.onfinish = () => {
      settle(is);
      run.cancel();
    };
  };
  const toggle = () => {
    if (!small.matches) return settle(!peek(open));
    const is = peek(open);
    begin();
    go(is ? 'folded' : 'open');
  };

  let there = false;
  effect(() => {
    const is = read(selected) !== undefined;
    // Another object in the same card is read from its beginning. The card itself stays as it is.
    if (is && there && card) card.scrollTop = 0;
    // Each card comes folded. One that leaves keeps its shape while it fades.
    if (is && !there && card) {
      moving?.cancel();
      stopGrowing();
      settle(false);
    }
    there = is;
  });
  onCleanup(() => {
    moving?.cancel();
    stopGrowing();
    sizes.disconnect();
  });
  return {
    toggle,
    attach: (el: HTMLElement) => {
      card = el;
      sizes.observe(el);
      pull(el, {
        // An open card scrolls under the finger: it is moved by its grip.
        takes: (e) => small.matches && (!peek(open) || !!(e.target as Element).closest('.grip')),
        begin,
        move: (way) => place(band(from + way, 0, Infinity)),
        end: (speed) => go(rest(at, speed, fold, peek(open))),
        cancel: () => go(peek(open) ? 'open' : 'folded'),
      });
      // The whole heading opens it.
      el.addEventListener('click', (e) => {
        if (small.matches && !peek(open) && !moving && !(e.target as Element).closest('button, a')) toggle();
      });
    },
  };
}

/** The handle between the card and the time bar (timeline.css). `hidden` is what the reader asked for; whether the bar
 *  is hidden also depends on the card being there. */
export function divider(hidden: Signal<boolean>) {
  let handle: HTMLElement | undefined,
    panel: HTMLElement | null | undefined,
    bar: HTMLElement | undefined,
    height = 0,
    from = 0,
    at = 0,
    there = false;
  // A turned phone has another bar.
  const sizes = new ResizeObserver(() => settle());
  onCleanup(() => sizes.disconnect());
  const measure = () => {
    if (!bar) {
      bar = panel!.querySelector<HTMLElement>('.timeline')!;
      sizes.observe(bar);
    }
    height = bar.offsetHeight;
  };
  /** The bar, the handle and the card go down together (timeline.css reads both). */
  const place = (to: number) => {
    at = to;
    panel!.style.setProperty('--sink', `${to}px`);
    panel!.style.setProperty('--sunk', String(height ? Math.max(0, Math.min(1, to / height)) : 0));
  };
  const settle = () => {
    // Not on the page yet.
    panel ??= handle?.closest<HTMLElement>('#panel');
    if (!panel || panel.hasAttribute('data-held')) return;
    const is = peek(hidden) && peek(selected) !== undefined && !peek(opened);
    if (is) measure();
    panel.toggleAttribute('data-sunk', is);
    place(is ? height : 0);
  };
  effect(() => {
    const is = read(selected) !== undefined;
    if (is === there) return;
    there = is;
    // Not from under a hand that sets the time.
    set(hidden, is && !peek(tapeHeld));
  });
  effect(() => {
    read(selected);
    read(hidden);
    read(opened);
    settle();
  });
  const release = (is: boolean) => {
    panel!.removeAttribute('data-held');
    set(hidden, is);
    settle();
  };
  return (el: HTMLElement) => {
    handle = el;
    pull(el, {
      takes: () => true,
      begin() {
        panel ??= el.closest<HTMLElement>('#panel');
        measure();
        from = peek(hidden) ? height : 0;
        panel!.setAttribute('data-held', '');
        place(from);
      },
      move: (way) => place(band(from + way, 0, height)),
      end: (speed) => release(hides(at, speed, height, peek(hidden))),
      cancel: () => release(peek(hidden)),
    });
  };
}
