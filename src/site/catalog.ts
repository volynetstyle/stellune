// Editorial entries are built into the static atlas. Times are UTC and scenes use Kyiv.
export const objects = [
  {
    id: 'moon', name: 'Moon', type: 'Natural satellite', size: '1,737 km', distance: '384,400 km',
    text: 'The dark plains visible at full Moon are ancient lava flows. Look along the boundary between light and shadow to see the rims of craters stand out.',
    time: '2026-08-28T22:00', fov: 1.2, image: '5587', credit: 'NASA Goddard Space Flight Center, Scientific Visualization Studio',
  },
  {
    id: 'mars', name: 'Mars', type: 'Rocky planet', size: '3,396 km', distance: '228 million km',
    text: 'Iron minerals in the dust give Mars its rusty colour. Follow it against the stars over several weeks to see how its position changes as Earth moves around the Sun.',
    time: '2026-12-25T00:00', fov: 8, image: 'PIA00407', credit: 'NASA / JPL / USGS',
  },
  {
    id: 'jupiter', name: 'Jupiter', type: 'Gas giant', size: '71,492 km', distance: '778 million km',
    text: 'Bands of clouds move in opposite directions across Jupiter. In the night sky, look for a bright, steady point near the path the Moon follows.',
    time: '2026-12-25T00:00', fov: 3, image: 'PIA22946', credit: 'Kevin M. Gill (CC BY), NASA / JPL-Caltech / SwRI / MSSS',
  },
  {
    id: 'saturn', name: 'Saturn', type: 'Gas giant', size: '60,268 km', distance: '1.4 billion km',
    text: 'Saturn’s rings are made of countless pieces of ice and rock. As Saturn orbits the Sun, the tilt of the rings as seen from Earth changes, altering the planet’s brightness.',
    time: '2026-10-21T19:00', fov: 4, image: 'PIA11141', credit: 'NASA / JPL / Space Science Institute',
  },
  {
    id: 'neptune', name: 'Neptune', type: 'Ice giant', size: '24,764 km', distance: '4.5 billion km',
    text: 'Neptune takes about 165 Earth years to circle the Sun. It is too faint to see with the unaided eye. Compare its position with nearby stars in the magnified view.',
    time: '2026-08-28T22:00', fov: 2, image: 'PIA01492', credit: 'NASA / JPL, Voyager 2',
  },
  {
    id: 'sun', name: 'Sun', type: 'Star', size: '695,700 km', distance: '149.6 million km',
    text: 'The Sun’s light travels for just over eight minutes to reach Earth. Near the horizon it passes through more atmosphere, which scatters much of the blue light out of our line of sight.',
    time: '2026-06-21T18:00', fov: 12, image: 'GSFC_20171208_Archive_e000759', credit: 'NASA / SDO',
  },
  {
    id: 'm31', name: 'Andromeda Galaxy', type: 'Spiral galaxy', size: '3.1', distance: '2.5 million ly',
    text: 'Under dark skies the bright centre of Andromeda appears as a faint oval. Start at the Great Square of Pegasus and follow the chain of stars into the constellation Andromeda.',
    image: 'PIA15416', credit: 'NASA / JPL-Caltech, GALEX',
  },
  {
    id: 'm42', name: 'Orion Nebula', type: 'Emission nebula', size: '4.0', distance: '1,500 ly',
    text: 'Find the three stars of Orion’s Belt and look just south for the shorter line of the Sword. Its hazy middle patch is a cloud of gas and dust where young stars are forming.',
    image: 'PIA01322', credit: 'NASA / JPL-Caltech / STScI',
  },
];

export const lessons = [
  {
    id: 'moon-phases', name: 'Reading the phases of the Moon', image: 'moon',
    text: 'The Sun illuminates half of the Moon. How much of that sunlit half faces Earth depends on where the Moon is in its orbit.',
    detail: 'Start with the crescent. The bright edge points towards the Sun, even after sunset. The faint light on the other side has taken a longer route, reflecting first from Earth and then from the Moon. This is earthshine.',
    scene: 't=2026-12-12T14:50:00Z&look=moon&fov=2', action: 'Observe the crescent',
  },
  {
    id: 'twilight', name: 'Why the sky changes colour', image: 'sun',
    text: 'Air molecules scatter short wavelengths more strongly than long ones. That scattered light gives a clear daytime sky its blue colour.',
    detail: 'Near sunset, the longer path through the atmosphere leaves the direct sunlight richer in red and gold. Open the sunset scene and move the time slider past sunset. High layers of air still catch sunlight after the ground falls into shadow.',
    scene: 't=2026-06-21T18:20:00Z&az=310&el=4&fov=65', action: 'Watch the sunset',
  },
];

export function sceneLink(query: string) {
  return '/sky/?' + query.replaceAll('&', '&amp;') + '&amp;rate=0';
}
