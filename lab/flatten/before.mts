// This build against the one before it, by pass (checks/ablate.mts).
import type { Group } from '../../checks/ablate.mts';

const variants = { before: { root: '../base' }, now: {} };
export const groups: Record<string, Group> = {
  day: { scenes: ['day-landscape'], sizes: ['390x844'], motion: 'relit', variants },
  moonlit: { scenes: ['moonlit'], sizes: ['390x844'], motion: 'relit', variants },
  night: { scenes: ['night-wide'], sizes: ['640x360'], motion: 'relit', variants },
};
