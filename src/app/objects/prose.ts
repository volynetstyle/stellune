// A few sentences about an object, for its card. The atlas pages have the same words (src/site/catalog.ts); the planets
// without a page have theirs here. Any other object has the one line of the encyclopedia.
import { canonical } from '../../astro/designations.ts';
import { objects } from '../../site/catalog.ts';

const TEXTS = new Map<string, string>([
  ...objects.map((o) => [canonical(o.name), o.text] as const),
  [
    canonical('Mercury'),
    'The smallest planet and the closest to the Sun, which it circles in 88 days. It never strays far from the Sun in our sky, so look for it low in the twilight.',
  ],
  [
    canonical('Venus'),
    'Thick, bright clouds make Venus the most brilliant planet in our sky. It appears in the west after sunset or in the east before sunrise, and shows phases like the Moon.',
  ],
  [
    canonical('International Space Station'),
    'The largest thing that people have built in space, 109 m from end to end, with a crew on board since November 2000. It crosses the sky in a few minutes as a steady light without a blink.',
  ],
  [
    canonical('Uranus'),
    'Uranus lies almost on its side and takes about 84 years to circle the Sun. Under a very dark sky it can just be seen with the naked eye.',
  ],
]);

export const prose = (name: string) => TEXTS.get(canonical(name));
