// What the card adds for the space station: the pass that is next, those after it, and what the numbers rest on. Its brightness is
// an estimate, and every place that shows it says so.
import { computed, read } from 'reflex-quant';
import type { Moment } from '../../astro/passes.ts';
import { DEG } from '../../astro/vec.ts';
import { towards } from '../objects/sight.ts';
import { begun, coming, next, trouble } from '../objects/station.ts';
import { offBy, type StationPass } from '../objects/stationPass.ts';
import { estimated, type Fact } from '../objects/observed.ts';
import { jumpTime, state } from '../state/settings.ts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** By the clock of the place. */
const local = (utcMs: number) => new Date(state.zone.local(utcMs)),
  clock = (utcMs: number) => local(utcMs).toISOString().slice(11, 19),
  day = (utcMs: number) => `${DAYS[local(utcMs).getUTCDay()]!} ${local(utcMs).getUTCDate()}`;
const way = ({ azimuth }: Moment) => `in the ${towards(azimuth / DEG).toLowerCase()}`,
  height = ({ elevation }: Moment) => `${Math.round(elevation / DEG)}°`;

/** As a reader needs it outside: when to look where. `underway`: it has begun. */
export function passFacts({ from, highest, to, seen, unseen, age }: StationPass, underway = false): Fact[] {
  const begins = seen?.from ?? from,
    ends = seen?.to ?? to;
  return [
    [
      underway ? (seen ? 'In sight from' : 'Passing from') : seen ? 'Next in sight' : 'Next pass',
      `${day(begins.utcMs)}, ${clock(begins.utcMs)}, ${seen?.appears ? 'out of the shadow' : 'over 10°'} ${way(begins)}`,
    ],
    ['Highest', `${clock(highest.utcMs)}, ${height(highest)} ${way(highest)}`],
    ['Ends', `${clock(ends.utcMs)}, ${seen?.fades ? 'into the shadow' : 'under 10°'} ${way(ends)}`],
    ['Brightest', seen ? estimated(seen.magnitude) : `not seen: it passes ${unseen!}`],
    ['Times', `within ${offBy(age)} s, 19 times in 20`],
  ];
}

const ESTIMATE =
  'The brightness is our estimate and no forecast: the mean of six passes that we measured on pictures of ESO’s all-sky camera at Paranal. Another pass may well be a magnitude brighter or fainter, and flashes of its panels are not foreseen. Its colour here is that of sunlight.';
const CREDIT = 'Way: NASA, Johnson Space Center · Pictures measured: ESO, programme 60.A-9300, CC BY 4.0';

const begin = ({ seen, from }: StationPass) => {
  // Time enough to look around.
  jumpTime((seen?.from ?? from).utcMs - 20_000);
  state.rate = 1;
};

export function Passes() {
  const facts = computed(() => {
    const pass = read(next);
    return pass ? passFacts(pass, read(begun)) : [];
  });
  const seen = computed(() => (read(coming) ?? []).filter((pass) => pass.seen));
  const words = computed(() => {
    if (read(trouble)) return read(trouble);
    const all = read(coming);
    if (!all) return 'Looking for its next passes…';
    return read(seen).length ? 'Passes in a dark sky. Choose one to see it:' : 'No pass in a dark sky for five days.';
  });
  return (
    <>
      <dl aria-label="Next pass" hidden={!read(facts).length}>
        {[0, 1, 2, 3, 4].map((i) => (
          <>
            <dt>{read(facts)[i]?.[0]}</dt>
            <dd>{read(facts)[i]?.[1]}</dd>
          </>
        ))}
      </dl>
      <p class="text">{read(words)}</p>
      <nav class="relations" aria-label="Passes of the space station" hidden={!read(seen).length}>
        {read(seen).map((pass) => (
          <button
            type="button"
            title={`Highest ${height(pass.highest)} ${way(pass.highest)}, ${estimated(pass.seen!.magnitude)}`}
            onClick={() => begin(pass)}
          >
            {`${day(pass.seen!.from.utcMs)}, ${clock(pass.seen!.from.utcMs).slice(0, 5)} · ${height(pass.highest)}`}
          </button>
        ))}
      </nav>
      <p class="notes">{ESTIMATE}</p>
      <p class="credit">{CREDIT}</p>
    </>
  );
}
