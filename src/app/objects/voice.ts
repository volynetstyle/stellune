// How the card speaks. What does not change what an observer does may be said with expression; what does is said so that
// it can be taken in one way only. So this is the last layer: it has nothing but the state that the light, the air and the
// sky have proved (sight.ts), and a remark stands only where that state makes it true. Every other state, and all that is
// low, keeps the plain words, and so does the explanation under them, always.
import type { Body } from '../../astro/catalog.ts';
import type { State, Verdict } from './sight.ts';

export interface Observation {
  /** What sight.ts says of it. */
  verdict: Verdict;
  name: string;
  body: Body | undefined;
  /** Where to look, exactly and as people say it (sight.ts). */
  place: string;
  where: string;
  /** Near the horizon, where a direction and a clear view matter most. */
  low: boolean;
  rising: boolean | undefined;
  /** The end of the day that it belongs to, if it is one. */
  time: 'evening' | 'morning' | undefined;
  /** The part of the Moon's disc that is lit, and whether that grows. */
  illuminated: number;
  waxing: boolean;
  /** Nothing else in that part of the sky is likely to be taken for it (rivals.ts): a judgement, and no in doubt. */
  alone: boolean;
  /** The eye sees it in the sky, and this view is too wide to show it (widestPixel in sight.ts). */
  lost?: boolean;
}
export interface Caption {
  /** Over the name: where it is, unless that is plain to see. */
  above: string;
  /** Under it: how well it is seen. */
  below: string;
  why: string;
}

/** How easily it is noticed: at once, with some care, or by no more than what the plain words say. */
const noticed = (state: State) =>
  state === 'bright' || state === 'sun' || state === 'eclipse'
    ? 'at once'
    : state === 'pale' || state === 'thin'
      ? 'with care'
      : 'no';
/** What tells people that it is the one: they know it; its light does; its colour does; nothing does. */
const recognised = ({ body, alone }: Observation) =>
  body === 'sun' || body === 'moon'
    ? 'known'
    : !alone
      ? 'no'
      : body === 'venus' || body === 'jupiter'
        ? 'by its light'
        : body === 'mars'
          ? 'by its colour'
          : 'no';
/** How much a direction helps to find it and to know it: not at all, as people say it, or exactly. */
export function guidance(o: Observation): 'none' | 'spoken' | 'exact' {
  const { state } = o.verdict,
    how = noticed(state);
  if (state === 'sun' || state === 'eclipse') return 'none';
  if (how === 'no' || o.low || recognised(o) === 'no') return 'exact';
  return recognised(o) === 'known' && how === 'at once' ? 'none' : 'spoken';
}

/** Lines of one place on the card, any of which may stand there. {where}: in the west; {evening}: or morning, and no
 *  such line where it is neither. */
type Lines = readonly string[];
/** The longest that a phone shows in one line, over the name, beside the button that closes the card, and under it. */
export const LONGEST = { above: 38, below: 40 };

const MOON = {
  above: [
    'Our familiar neighbour',
    'You probably spotted it already',
    'That big thing in the sky',
    'The usual suspect',
    'Yes, that one',
    'No map required',
    'Needs no introduction',
    'The one with footprints on it',
    'Next stop from Earth',
    'It has been following you around',
  ],
  full: ['All of it, for once', 'Full, round and not shy', 'The full version'],
  half: ['Half a Moon. The rest is still there.', 'Half of it, as advertised'],
  crescent: ['A slice of the Moon', 'The Moon, in small portions'],
  growing: ['Not quite full. Give it a few days.'],
  below: [
    'No telescope. No detective work.',
    'Rather difficult to miss',
    "The sky isn't exactly hiding it",
    'Visible without further equipment',
    'Your eyes will do',
    'Not exactly hiding',
    'Look up. That is the whole procedure.',
    'Only a cloud could get in the way',
    'Finding it is not the hard part',
    'Even the city lights gave up',
  ],
};
const PALE_MOON = {
    above: [
      'Yes, the Moon comes out during the day',
      'The Moon, on the day shift',
      'Nobody told it that it is daytime',
      'The night light, left on',
      'Not lost. It does this often.',
    ],
    below: ['Pale. Look carefully {where}.', 'Look carefully, {where}', 'Faint but there, {where}'],
  },
  THIN_MOON = {
    above: ['A thin {evening} crescent', 'Barely a Moon', 'The Moon, in trace amounts', 'A sliver, no more'],
    below: ['Easy to overlook {where}', 'Look twice, {where}', 'Slight enough to miss {where}'],
  };
const SUN = {
  above: [
    'You may have noticed it',
    'Responsible for the lighting',
    'The local star',
    "The reason it's daytime",
    'Our nearest star, by some distance',
    'As it was eight minutes ago',
    'The one everything here goes around',
    'Runs the whole show',
  ],
  rising: ['Just clocking in', 'Starting the day shift'],
  setting: ['About to call it a day', 'Nearly done for today'],
  // Under it is the one warning, always in the same words (finder.ts).
};
const VENUS = {
    above: [
      'The brightest point {where}',
      'Ridiculously bright, {where}',
      'Not subtle, {where}',
      'Stealing the show {where}',
    ],
    below: [
      "No, it's not a UFO",
      'Often mistaken for something dramatic',
      'Your eyes are sufficient',
      'Called the {evening} star. Still a planet.',
      'Not a plane. It is not going to land.',
      'Outshines every star of the night',
      'Overdressed for the occasion',
    ],
  },
  JUPITER = {
    above: [
      'The bright one {where}',
      'Unusually bright, {where}',
      'Posing as a star {where}',
      'Hardly hiding, {where}',
      'A brighter suspect, {where}',
    ],
    below: [
      "Subtlety isn't its thing",
      'A planet with no interest in blending in',
      'No telescope necessary',
      'Suspiciously bright',
      'Brighter than any star of the night',
      'Binoculars may add a moon or four',
      'Too steady for a star. Nice try.',
    ],
  },
  MARS = {
    above: [
      'The reddish one {where}',
      'That reddish point {where}',
      'Suspiciously red, {where}',
      'Slightly rusty, {where}',
    ],
    below: [
      'The colour gives it away',
      'Not a malfunctioning star',
      'No telescope, just decent eyesight',
      'Red. For once, a useful clue.',
      'Currently inhabited by robots',
    ],
  };
/** Of anything bright that people do not know by sight: over it is where to look, and this is under it. */
const BRIGHT: Lines = [
  'Bright, hard to miss',
  'Your eyes will do',
  'No telescope necessary',
  'No equipment, no excuses',
  'Bright enough for a city sky',
  'City lights are no excuse',
];
/** Of one object, when it is bright. Each is a fact about it, and holds on any night. */
const OWN: Readonly<Record<string, Lines>> = {
  Mercury: ['A rare catch', 'Seldom seen this well', 'Usually hides beside the Sun'],
  Saturn: ['Rings: telescope. Planet: just eyes.', 'Too steady for a star'],
  Sirius: ['The brightest star of the night sky', 'The twinkling is our air, not the star'],
  Canopus: ['Second brightest, and far less famous'],
  Arcturus: ["The Big Dipper's handle points to it"],
  Vega: ['Was the pole star once. Will be again.'],
  Betelgeuse: ['Due to explode. Probably not tonight.'],
  Antares: ['Its name means the rival of Mars'],
  Polaris: ['Famous for its place, not its brightness', 'Stays put while the others go around'],
};

/** What may be said over the name and under it; nothing where the plain words stay. */
export function lines(o: Observation): { above?: Lines; below?: Lines } {
  const { above, below } = remarks(o),
    apt = (all: Lines) => (o.time ? all : all.filter((line) => !line.includes('{evening}')));
  return { above: above && apt(above), below: below && apt(below) };
}
/** What is said of the lit part of the Moon. As long as this is the same, so is every word. */
export const phaseOf = (illuminated: number) =>
  illuminated > 0.985
    ? 'full'
    : illuminated > 0.88
      ? 'almost'
      : illuminated < 0.25
        ? 'crescent'
        : illuminated > 0.45 && illuminated < 0.55
          ? 'half'
          : '';
function remarks(o: Observation): { above?: Lines; below?: Lines } {
  const { body, low, rising, illuminated, name } = o,
    { state } = o.verdict;
  if (state === 'eclipse') return { above: ['The Moon is in the way'] };
  if (state === 'sun') {
    const way = !low || rising === undefined ? [] : rising ? SUN.rising : SUN.setting;
    return { above: way.length ? way : SUN.above };
  }
  if (noticed(state) === 'no' || low) return {};
  if (body === 'moon') {
    if (state === 'pale') return PALE_MOON;
    if (state === 'thin') return THIN_MOON;
    const phase = phaseOf(illuminated),
      apt = phase === 'almost' ? (o.waxing ? MOON.growing : []) : phase ? MOON[phase] : [];
    return { above: [...apt, ...MOON.above], below: MOON.below };
  }
  const spoken = guidance(o) === 'spoken';
  if (body === 'venus') return { above: spoken ? VENUS.above : undefined, below: VENUS.below };
  if (body === 'jupiter') return { above: spoken ? JUPITER.above : undefined, below: JUPITER.below };
  // Its colour is a clue only where nothing else is red.
  if (body === 'mars') return spoken ? MARS : { below: BRIGHT };
  return { below: [...(OWN[name] ?? []), ...BRIGHT] };
}

/** How the words of a line begin: "bright" and "brighter" are one word to a reader. */
const stems = (line: string) => (line.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((word) => word.slice(0, 4));
const echoes = (a: string, b: string) => {
  const said = stems(a);
  return stems(b).some((stem) => said.includes(stem));
};

const common = (a: number, b: number): number => (b ? common(b, a % b) : a);

/** The rows of the lines over the name and under it at this draw. */
function pair(above: Lines, below: Lines, draw: number): [over: number, under: number] {
  const a = above.length,
    n = below.length,
    // Both go on by one, and once all pairs in step have been, by one more against each other.
    turn = (at: number) => (at + Math.floor((at * common(a, n)) / (a * n))) % n,
    over = draw % a,
    own = turn(draw);
  if (!echoes(above[over]!, below[own]!)) return [over, own];
  // The two never say the same word. Another line steps in, but not one that the draw before or after this one has.
  const before = draw ? pair(above, below, draw - 1)[1] : -1,
    after = turn(draw + 1);
  let found = own;
  for (let k = n - 1; k > 0; k--) {
    const other = (own + k) % n;
    if (!echoes(above[over]!, below[other]!) && other !== before && (other !== after || found === own)) found = other;
  }
  return [over, found];
}

/** Said of what the eye sees and the picture does not. */
export const ZOOM = ' · zoom in',
  LOST_HERE = ' This wide view is too small to show it: zoom in to see it here.';

/** `draw` chooses among the lines: the next one is another in both places, and every line has its turn. */
export function caption(o: Observation, draw: number): Caption {
  const { verdict, place } = o;
  // No remark on a light that is not there to be seen.
  if (o.lost) return { above: place, below: verdict.words + ZOOM, why: verdict.why + LOST_HERE };
  const { above, below } = lines(o);
  const fill = (line: string) => line.replace('{where}', o.where).replace('{evening}', o.time ?? '');
  const [a, b] = pair((above ?? ['']).map(fill), (below ?? ['']).map(fill), draw);
  const over = above && fill(above[a]!),
    under = below && fill(below[b]!);
  return {
    above: over ?? place,
    below: under ?? verdict.words,
    // What a remark took the place of is said here.
    why: [over && place, under && under !== verdict.words && verdict.words]
      .filter(Boolean)
      .map((plain) => plain + '. ')
      .concat(verdict.why)
      .join(''),
  };
}
