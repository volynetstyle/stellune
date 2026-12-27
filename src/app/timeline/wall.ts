// The clock on the wall at the place, as the panels show and set it.
import { computed, read } from 'reflex-quant';
import { jumpTime, second, state } from '../state/settings.ts';
import { isNow, within } from './tape.ts';

export const DAY = 86400;

/** What it says, as seconds whose UTC fields read as it. */
export const local = computed(() => Math.floor(state.zone.local(read(second) * 1000) / 1000));
export const iso = computed(() => new Date(read(local) * 1000).toISOString());
/** The same to the minute: what a second changes is not worked out again. */
const minute = computed(() => Math.floor(read(local) / 60));
export const isoMinute = computed(() => new Date(read(minute) * 60000).toISOString());
export const offset = computed(() => state.zone.label(read(second) * 1000));
/** Time at rest is not now for long. */
export const live = computed(() => isNow(read(second) * 1000, state.rate, Date.now()));

export const play = () => (state.rate = state.rate === 0 ? 1 : 0);
export const now = () => jumpTime(Date.now());
export function stepDay(days: number) {
  // The same time on the wall, also over a change of summer time.
  const next = state.zone.utc(state.zone.local(state.utcMs) + days * DAY * 1000);
  if (next === within(next)) jumpTime(next);
}
