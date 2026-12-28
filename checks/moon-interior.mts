// The Moon's interior without its 16 limbs and without the sky behind it, against the builds before: equal pixels.
import type { Group } from './ablate.mts';
import { COST_SCENES } from './scenes.mts';

Object.assign(COST_SCENES, {
  full: 't=2026-08-28T22:00:00Z&look=moon&fov=0.6',
  low: 't=2026-08-28T19:00:00Z&lat=45&lon=0&h=0&look=moon&fov=0.7&terrain=0',
  crescent: 't=2026-12-12T14:50:00Z&look=moon&fov=3',
  quarter: 't=2026-08-20T19:30:00Z&look=moon&fov=1.2',
  eclipsed: 't=2025-03-14T05:45:00Z&lat=3&lon=-85&look=moon&fov=0.6&terrain=0',
  solar: 't=2026-08-12T17:45:00Z&lat=65.2&lon=-25.2&look=sun&fov=1.2&terrain=0',
  limb: 't=2026-08-28T22:00:00Z&look=moon&fov=0.05',
  wide: 't=2026-08-28T21:00:00Z&az=150&el=15&fov=70',
  widest: 't=2026-08-28T22:00:00Z&az=180&el=30&fov=140&terrain=0',
});
const scenes = ['full', 'low', 'crescent', 'quarter', 'eclipsed', 'solar', 'limb', 'wide', 'widest'];
const margin = '> 0.5 * frame.pixelAngle + 0.03 * bend + 1e-3 * alpha';
const file = 'shaders/scene.wgsl';
export const groups: Record<string, Group> = Object.fromEntries(
  scenes.map((scene) => [
    scene,
    {
      scenes: [scene],
      sizes: ['800x600', '390x844@1'],
      motion: 'turning',
      variants: {
        before: { root: '../base' },
        'one limb': { root: '../one' },
        'no sky behind': { root: '.' },
        // Faults that the comparison has to find.
        'FAULT whole to the edge': { root: '.', edits: { [file]: [[margin, '> 0.0']] } },
        'FAULT sky lost at the limb': { root: '.', edits: { [file]: [['skyMask > 0.0)', 'skyMask > 0.5)']] } },
      },
    } satisfies Group,
  ]),
);
