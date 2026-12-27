import lookup from '@photostructure/tz-lookup';
import { expect, it } from 'vitest';
import { PLACES } from '../src/app/places/places.ts';
import { nautical, Zone, zoneAt } from '../src/app/places/zone.ts';

const HOUR = 3_600_000;

it('follows summer time, and goes back from the wall to the instant', () => {
  const kyiv = new Zone('Europe/Kiev');
  expect(kyiv.offset(Date.UTC(2026, 7, 12)) / HOUR).toBe(3);
  expect(kyiv.offset(Date.UTC(2026, 11, 12)) / HOUR).toBe(2);
  // Through both changes of the year, hour by hour: 25 October 03:00–04:00 comes twice, and the first is meant.
  for (const start of [Date.UTC(2026, 2, 28, 12), Date.UTC(2026, 9, 24, 12)])
    for (let i = 0; i < 48; i++) {
      const t = start + i * HOUR,
        back = kyiv.utc(kyiv.local(t));
      expect(back === t || (kyiv.local(back) === kyiv.local(t) && back < t)).toBe(true);
    }
  // 03:30 on 29 March is skipped.
  expect(kyiv.local(kyiv.utc(Date.UTC(2026, 2, 29, 3, 30)))).toBe(Date.UTC(2026, 2, 29, 4, 30));
});

it('names the offset as a clock does', () => {
  const t = Date.UTC(2026, 0, 1);
  expect(['Europe/Kiev', 'UTC', 'Asia/Kathmandu', 'America/St_Johns'].map((name) => new Zone(name).label(t))).toEqual([
    'UTC+2',
    'UTC',
    'UTC+5:45',
    'UTC−3:30',
  ]);
});

it('knows the zone of every place in the list and of any other', async () => {
  for (const p of PLACES)
    for (const t of [Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1)])
      expect(new Zone(p.zone).offset(t), p.name).toBe(new Zone(lookup(p.latitude, p.longitude)).offset(t));
  expect((await zoneAt(35.7, 139.7)).name).toBe('Asia/Tokyo');
  expect(nautical(-70).label(0)).toBe('UTC−5');
  // The open ocean, north of Hawaii.
  expect((await zoneAt(35, -150)).label(Date.UTC(2026, 0, 1))).toBe('UTC−10');
});
