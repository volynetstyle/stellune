// The component with the tiles of the original. ?columns=4: never more columns than the original had.
import { ControlCenter, type TileSpec } from '../../src/app/ui/control-center/control-center.ts';
import { mediaFace, switchFace } from '../../src/app/ui/control-center/faces.ts';
import { mix, span } from '../../src/app/ui/control-center/grid.ts';
import { icons } from '../../src/app/ui/control-center/icons.ts';

const names: Record<keyof typeof icons, string> = {
  sun: 'Brightness',
  access: 'Access',
  note: 'New note',
  timer: 'Timer',
  scan: 'Scan code',
  contrast: 'Dark mode',
  wave: 'Recognise',
  watch: 'Ping watch',
};
const tiles: TileSpec[] = [
  {
    id: 'media',
    name: 'La Fuerte',
    sizes: [[2, 2], [4, 1]], // prettier-ignore
    face: mediaFace({ title: 'La Fuerte', artist: 'Shakira & Bizarrap' }),
  },
  ...(Object.keys(names) as (keyof typeof icons)[]).map(
    (id): TileSpec => ({
      id,
      name: names[id],
      sizes: [[1, 1], [2, 1]], // prettier-ignore
      face: switchFace({ name: names[id], icon: icons[id] }),
    }),
  ),
];
const columns = Number(new URLSearchParams(location.search).get('columns')) || undefined;
const center = new ControlCenter({ tiles, columns, edit: true });
document.getElementById('here')!.append(center.el);

// The gesture of the original, until someone takes over: seconds from the grab, how much of the width and the height.
const PATH: [number, number, number][] = [[0, 0, 0], [0.09, 0.03, 0.22], [0.25, 0.12, 0.49], [0.37, 0.22, 0.6], [0.45, 0.28, 0.69], [0.53, 0.45, 0.8], [0.6, 0.66, 0.86], [0.68, 0.86, 0.94], [0.78, 1, 1], [0.86, 1, 1]]; // prettier-ignore
let demo = !matchMedia('(prefers-reduced-motion: reduce)').matches;
const stop = () => {
  if (demo) center.release();
  demo = false;
};
addEventListener('pointerdown', stop, true);
addEventListener('keydown', stop, true);
// A touch beside the controls leaves the edit mode, and another returns to it.
addEventListener('click', (e) => {
  if (!(e.target as Element).closest('.cc-unit, button')) center.edit = !center.edit;
});

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
for (let there = true; demo; there = !there) {
  await wait(1100);
  if (!demo) break;
  center.grab('media');
  const start = performance.now(),
    total = PATH.at(-1)![0];
  for (let t = 0; demo && t < total; t = (performance.now() - start) / 1000) {
    const u = there ? t : total - t,
      i = Math.max(1, PATH.findIndex((p) => p[0] >= u)),
      a = PATH[i - 1]!,
      b = PATH[i]!,
      k = (u - a[0]) / (b[0] - a[0]);
    center.pull(
      mix(span(2), span(4), mix(a[1], b[1], k)),
      mix(span(2), span(1), mix(a[2], b[2], k)),
    );
    await new Promise(requestAnimationFrame);
  }
  if (demo) center.release();
  await wait(700);
}
