// What a hand does to an element, for whoever follows it: the sky (gesture.ts), the tape of time (src/app/timeline/tape.ts),
// picking an object, waking the panels.
import { TAP, type Sample } from './gesture.ts';

/** What follows a finger from its touch to its lift. The handlers record; it moves with the frames. */
export interface Hand {
  /** Whether it takes this finger. */
  press(id: number, sample: Sample, touch: boolean): boolean;
  /** Whether that moves it. */
  move(id: number, samples: readonly Sample[]): boolean;
  /** `taken`: by the system, and not lifted. */
  release(id: number, time: number, taken?: boolean): void;
  /** Whether it goes on by itself. */
  readonly active: boolean;
}

// clientX and clientY stay in the coordinates of the viewport even when a captured pointer leaves the element.
const sample = (e: PointerEvent): Sample => ({ x: e.clientX, y: e.clientY, time: e.timeStamp });

export function followHand(element: HTMLElement, hand: Hand, moving: () => void, pressed?: () => void) {
  element.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !hand.press(e.pointerId, sample(e), e.pointerType === 'touch')) return;
    element.setPointerCapture(e.pointerId);
    pressed?.();
  });
  element.addEventListener('pointermove', (e) => {
    // Browsers send one event a frame. The samples between tell the speed (they need a secure context).
    const all = e.getCoalescedEvents?.() ?? [];
    if (hand.move(e.pointerId, all.length ? all.map(sample) : [sample(e)])) moving();
  });
  element.addEventListener('pointerup', (e) => {
    hand.release(e.pointerId, e.timeStamp);
    if (hand.active) moving();
  });
  for (const type of ['pointercancel', 'lostpointercapture'] as const)
    element.addEventListener(type, (e) => hand.release(e.pointerId, e.timeStamp, true));
}

/** A tap: the only finger went down and up, and stayed where it was. `drag`: one finger alone has begun to move. Two fingers
 *  do neither, but the one that is left of them can still drag. */
export function onTap(element: HTMLElement, tap: (up: PointerEvent, down: PointerEvent) => void, drag?: () => void) {
  let down: PointerEvent | undefined;
  /** Where each finger was when the number of them last changed. */
  const from = new Map<number, { x: number; y: number }>();
  let dragged = false;
  element.addEventListener('pointerdown', (e) => {
    down = undefined;
    if (e.button !== 0) return;
    // The first finger of all: whatever was left of others is over.
    if (e.isPrimary) from.clear();
    from.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (from.size === 1) down = e;
    dragged = false;
  });
  element.addEventListener('pointermove', (e) => {
    const start = from.get(e.pointerId);
    if (!start || dragged) return;
    if (from.size > 1) {
      // It is where the finger is once it is alone that a drag begins from.
      start.x = e.clientX;
      start.y = e.clientY;
      return;
    }
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= TAP) return;
    dragged = true;
    down = undefined;
    drag?.();
  });
  element.addEventListener('pointercancel', (e) => {
    from.delete(e.pointerId);
    down = undefined;
  });
  element.addEventListener('pointerup', (e) => {
    const start = down;
    from.delete(e.pointerId);
    down = undefined;
    if (start?.pointerId === e.pointerId) tap(e, start);
  });
}
