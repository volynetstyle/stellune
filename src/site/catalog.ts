// Editorial entries are built into the static atlas. Times are UTC and scenes use Kyiv.
export const objects = [
  {
    id: 'moon',
    title: 'The Moon: seas, craters and when to see it full',
    name: 'Moon',
    type: 'Natural satellite',
    size: '1,737 km',
    distance: '384,400 km',
    text: 'The dark plains visible at full Moon are ancient lava flows. Look along the boundary between light and shadow to see the rims of craters stand out.',
    time: '2026-08-28T22:00',
    fov: 1.2,
    image: '5587',
    credit: 'NASA Goddard Space Flight Center, Scientific Visualization Studio',
  },
  {
    id: 'mars',
    title: 'Mars: why it is red and when to see it',
    name: 'Mars',
    type: 'Rocky planet',
    size: '3,396 km',
    distance: '228 million km',
    text: 'Iron minerals in the dust give Mars its rusty colour. Follow it against the stars over several weeks to see how its position changes as Earth moves around the Sun.',
    time: '2026-12-25T00:00',
    fov: 8,
    image: 'PIA00407',
    credit: 'NASA / JPL / USGS',
  },
  {
    id: 'jupiter',
    title: 'Jupiter: cloud bands and when to see it in the night sky',
    name: 'Jupiter',
    type: 'Gas giant',
    size: '71,492 km',
    distance: '778 million km',
    text: 'Bands of clouds move in opposite directions across Jupiter. In the night sky, look for a bright, steady point near the path the Moon follows.',
    time: '2026-12-25T00:00',
    fov: 3,
    image: 'PIA22946',
    credit: 'Kevin M. Gill (CC BY), NASA / JPL-Caltech / SwRI / MSSS',
  },
  {
    id: 'saturn',
    title: 'Saturn: the rings and when to see them',
    name: 'Saturn',
    type: 'Gas giant',
    size: '60,268 km',
    distance: '1.4 billion km',
    text: 'Saturn’s rings are made of countless pieces of ice and rock. As Saturn orbits the Sun, the tilt of the rings as seen from Earth changes, altering the planet’s brightness.',
    time: '2026-10-21T19:00',
    fov: 4,
    image: 'PIA11141',
    credit: 'NASA / JPL / Space Science Institute',
  },
  {
    id: 'neptune',
    title: 'Neptune: the farthest planet and how to find it',
    name: 'Neptune',
    type: 'Ice giant',
    size: '24,764 km',
    distance: '4.5 billion km',
    text: 'Neptune takes about 165 Earth years to circle the Sun. It is too faint to see with the unaided eye. Compare its position with nearby stars in the magnified view.',
    time: '2026-08-28T22:00',
    fov: 2,
    image: 'PIA01492',
    credit: 'NASA / JPL, Voyager 2',
  },
  {
    id: 'sun',
    title: 'The Sun: size, distance and why sunsets are red',
    name: 'Sun',
    type: 'Star',
    size: '695,700 km',
    distance: '149.6 million km',
    text: 'The Sun’s light travels for just over eight minutes to reach Earth. Near the horizon it passes through more atmosphere, which scatters much of the blue light out of our line of sight.',
    time: '2026-06-21T18:00',
    fov: 12,
    image: 'GSFC_20171208_Archive_e000759',
    credit: 'NASA / SDO',
  },
  {
    id: 'm31',
    title: 'Andromeda Galaxy (M31): how to find it in the sky',
    name: 'Andromeda Galaxy',
    type: 'Spiral galaxy',
    constellation: 'Andromeda',
    size: '3.1',
    distance: '2.5 million ly',
    text: 'Under dark skies the bright centre of Andromeda appears as a faint oval. Start at the Great Square of Pegasus and follow the chain of stars into the constellation Andromeda.',
    image: 'PIA15416',
    credit: 'NASA / JPL-Caltech, GALEX',
  },
  {
    id: 'm42',
    title: 'Orion Nebula (M42): how to find it in the sky',
    name: 'Orion Nebula',
    type: 'Emission nebula',
    constellation: 'Orion',
    size: '4.0',
    distance: '1,500 ly',
    text: 'Find the three stars of Orion’s Belt and look just south for the shorter line of the Sword. Its hazy middle patch is a cloud of gas and dust where young stars are forming.',
    image: 'PIA01322',
    credit: 'NASA / JPL-Caltech / STScI',
  },
];

export interface Lesson {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  /** For those who find the page; the text, where it says enough. */
  readonly description?: string;
  readonly text: string;
  readonly detail: readonly string[];
  /** The sky of this moment, if none. */
  readonly scene?: string;
  readonly action: string;
}
export const lessons: readonly Lesson[] = [
  {
    id: 'moon-phases',
    name: 'Reading the phases of the Moon',
    image: 'moon',
    text: 'The Sun illuminates half of the Moon. How much of that sunlit half faces Earth depends on where the Moon is in its orbit.',
    detail: [
      'Start with the crescent. The bright edge points towards the Sun, even after sunset. The faint light on the other side has taken a longer route, reflecting first from Earth and then from the Moon. This is earthshine.',
    ],
    scene: 't=2026-12-12T14:50:00Z&look=moon&fov=2',
    action: 'Observe the crescent',
  },
  {
    id: 'twilight',
    name: 'Why the sky changes colour',
    image: 'sun',
    text: 'Air molecules scatter short wavelengths more strongly than long ones. That scattered light gives a clear daytime sky its blue colour.',
    detail: [
      'Near sunset, the longer path through the atmosphere leaves the direct sunlight richer in red and gold. Open the sunset scene and drag the time past sunset. High layers of air still catch sunlight after the ground falls into shadow.',
    ],
    scene: 't=2026-06-21T18:20:00Z&az=310&el=4&fov=65',
    action: 'Watch the sunset',
  },
  {
    id: 'bright-star',
    name: 'What is that bright star?',
    image: 'jupiter',
    description:
      'A very bright star in the evening or before dawn is most often Venus or Jupiter. How to tell a planet, a star, a satellite and an aircraft apart.',
    text: 'The brightest “star” in the sky is most often a planet. If it outshines everything but the Moon and stands in the west after sunset, or in the east before sunrise, it is Venus.',
    detail: [
      'Venus never strays more than 47° from the Sun, so it is not there in the middle of the night. A brilliant, steady, cream-coloured point high at midnight is Jupiter. Mars is orange, and rivals Jupiter for a few weeks about every two years. Saturn is fainter and yellowish.',
      'Watch whether it twinkles. A star is so far away that it is a mere point, and moving air makes it flicker, most of all when it is low. A planet is a tiny disc, and its light is far steadier. A star low in the south on a winter evening in Europe or North America that flashes in all colours is Sirius, the brightest true star of the night.',
      'If it moves, count. A steady light that crosses the sky in a few minutes and fades out is a satellite, and a very bright one is often the International Space Station. Lights that blink are aircraft.',
      'To be sure, open the sky for your own place, turn to where you see it and touch it: the planetarium tells its name.',
    ],
    action: 'Open the sky as it is now',
  },
  {
    id: 'find-planets',
    name: 'How to find planets in the night sky',
    image: 'saturn',
    description:
      'Which planets you can see without a telescope, where in the sky to look for them, and how to tell them from stars.',
    text: 'Five planets can be seen without a telescope: Mercury, Venus, Mars, Jupiter and Saturn. They all keep to one path across the sky, the one that the Sun and the Moon follow too.',
    detail: [
      'This path is the ecliptic, the plane of the Solar System seen from inside. From Europe and North America it runs through the southern half of the sky, and from Australia and South Africa through the northern half. A bright point far from it is a star.',
      'Mercury and Venus circle nearer to the Sun than Earth does, so they only appear in the west after sunset or in the east before sunrise. Mercury stays low in the twilight and is gone within an hour or so.',
      'Mars, Jupiter and Saturn can stand anywhere along the path. The best time for each is its opposition, when Earth passes between it and the Sun and it is up all night. The <a href="/calendar/">calendar</a> has the dates and says, month by month, where each planet is.',
      'Binoculars held still show up to four moons beside Jupiter. The rings of Saturn take a small telescope.',
    ],
    action: 'Find the planets now',
  },
];

export function sceneLink(query: string) {
  return '/sky/?' + query.replaceAll('&', '&amp;') + '&amp;rate=0';
}
