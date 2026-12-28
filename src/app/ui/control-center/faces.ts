// What the tiles of the control centre show: a switch, and what is playing. Any other is a Face of its own.
import type { Face } from './control-center.ts';
import { clamp, mix, PITCH, span } from './grid.ts';
import { AIR, ART, centred, PAUSE, PLAY, SKIP } from './icons.ts';

/** The tile's edge lies this far inside its slot, from which the parts are measured. */
const RIM = 4;

function part(tag: 'div' | 'button', name: string, label?: string, html = '') {
  const el = document.createElement(tag);
  el.className = name;
  if (el instanceof HTMLButtonElement) el.type = 'button';
  if (label) el.setAttribute('aria-label', label);
  el.innerHTML = html;
  return el;
}
const put = (el: HTMLElement, x: number, y: number, scale = 1) => {
  el.style.transform = `translate(${(x - RIM).toFixed(2)}px, ${(y - RIM).toFixed(2)}px) scale(${scale.toFixed(4)})`;
};

/** `icon`: one of `icons`. */
export function switchFace(options: {
  name: string;
  icon: string;
  on?: boolean;
  onpress?: (on: boolean) => void;
}): Face {
  const { name, icon, onpress } = options;
  let on = options.on ?? false,
    arranging = false;
  const el = part('button', 'cc-switch', name),
    label = part('div', 'cc-label cc-fade cc-off');
  label.textContent = name;
  el.append(part('div', 'cc-icon', undefined, centred(93, icon)), label);
  el.setAttribute('aria-pressed', String(on));
  el.onclick = () => {
    if (arranging) return;
    on = !on;
    el.setAttribute('aria-pressed', String(on));
    onpress?.(on);
  };
  return {
    el,
    draw: (w) => void label.classList.toggle('cc-off', w < span(2) - 25),
    edit(now) {
      arranging = now;
      el.tabIndex = now ? -1 : 0;
      el.setAttribute('aria-disabled', String(now));
    },
  };
}

/** `art`: HTML of the cover, 72 by 72; it is put in as it is. */
export function mediaFace(options: {
  title: string;
  artist: string;
  art?: string;
  playing?: boolean;
  onplay?: (on: boolean) => void;
  onskip?: (by: 1 | -1) => void;
  onoutput?: () => void;
}): Face {
  const { title, artist, onplay, onskip, onoutput } = options;
  let playing = options.playing ?? true;
  const text = (width: number) => {
    const el = part('div', 'cc-text cc-fade'),
      b = document.createElement('b'),
      span = document.createElement('span');
    el.style.width = width + 'px';
    b.textContent = title;
    span.textContent = artist;
    el.append(b, span);
    return el;
  };
  const el = part('div', 'cc-media'),
    art = part('div', 'cc-art', undefined, options.art ?? ART),
    below = text(160),
    beside = text(158),
    back = part('button', 'cc-back cc-fade', 'Previous track', centred(44, SKIP)),
    play = part('button', 'cc-play'),
    next = part('button', 'cc-next', 'Next track', centred(44, SKIP)),
    output = part('button', 'cc-output', 'Audio output', centred(54, AIR));
  const show = () => {
    play.innerHTML = centred(44, playing ? PAUSE : PLAY);
    play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  };
  show();
  play.onclick = () => {
    playing = !playing;
    show();
    onplay?.(playing);
  };
  back.onclick = () => onskip?.(-1);
  next.onclick = () => onskip?.(1);
  output.onclick = () => onoutput?.();
  el.append(art, below, beside, back, play, next, output);
  return {
    el,
    draw(w, h, held) {
      // Everything keeps to the edge it belongs to; "low" is how far the tile is from square to strip.
      const low = clamp((span(2) - h) / PITCH),
        wide = clamp((w - span(2)) / (span(4) - span(2))),
        s = clamp(low / 0.7),
        y = mix(h - 38, h / 2 + 0.5, low) - 22;
      put(art, 22.7 - 4.4 * low, 23 - 5 * low, 1 - 0.1 * low);
      put(back, 48.3 - 22, y);
      put(play, w - mix(106.3, 158, s) - 22, y);
      put(next, w - mix(48, 100.7, s) - 22, y);
      put(output, w - mix(51, 40.3, wide) - 27, 50.3 - wide - 27, 1 - 0.185 * wide);
      put(below, 27, 102);
      put(beside, 97.7, 25);
      back.classList.toggle('cc-off', low > 0.38);
      below.classList.toggle('cc-off', held || low > 0.12);
      beside.classList.toggle('cc-off', wide < 0.93 || low < 0.9);
    },
  };
}
