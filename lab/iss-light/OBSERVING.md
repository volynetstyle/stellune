# Measuring the space station with a camera

A plan. Nothing of it has been done, and no program for the pictures is written before the first ones are there.

## What is to come out

The brightness of one pass as a median and two intervals, 68 % and 95 %, that the pass will fall into. Never a single number, and never the error
of a mean in the place of the error of a pass. The law is that of README.md: a line in the phase angle at 1000 km. The colour comes with
it, since a raw picture has three bands.

## The method

That of the [Steward Observatory survey](https://doi.org/10.1088/1538-3873/acf40c) of Starlink and OneWeb ([arXiv:2311.14092](https://arxiv.org/abs/2311.14092)):
the camera stands still, the satellite draws a trail, and the whole trail is inside the picture. Its light is the sum over the trail, less the same
field without it. The stars of the same picture had the same exposure, so neither the length of the exposure nor the speed of the
station enters. They used a telescope of 180 mm with a field of 4.2°. Whether a wide lens does as well is what the trial has to show.

A trail is also what keeps the station from burning out. With a lens of 24 mm and pixels of 6 µm it crosses a pixel in 14 ms, so in an
exposure of 3 s its trail is as bright in a pixel as a star 4.9 mag fainter: at −3 mag like a star of 1.9.

## Taking a pass

[windows.mts](windows.mts) lists the passes for a place: in the whole Sun, over 20°, the Sun 6° or more under the horizon. The place is not sent anywhere.

1. Raw files. A tripod. Everything by hand and the same for all pictures: 3 s, f/4 or so, a sensitivity at which a star of magnitude 0 to 1 stays
   under half of the full scale. Focus on the stars, then a little off it, so that a star covers 3 or 4 pixels.
2. Off: stabilisation, night mode, several exposures in one, noise reduction. The position in the file: off as well.
3. Ten minutes before: point to the middle of the pass and take ten pictures.
4. During the pass: one picture after another without touching anything. A trail that the edge cuts is not used. If one field does not hold
   the pass, turn the camera once and take ten pictures there afterwards.
5. **The swept star**, three times: in one exposure turn the camera slowly by some 3° over Jupiter or a star brighter than magnitude 1,
   between two exposures in which it stands still. This makes a trail of a known brightness.
6. Ten pictures of an evenly lit white surface with the same lens, opening and focus.

A clock right to a minute is enough: where the trail begins among the stars tells the time better, from NASA's trajectory. The place has to be known to
1 km, and stays with the observer.

## From pictures to numbers

1. Less the black level, divided by the even surface.
2. The stars of the picture against the catalogue that Stellune has: where the picture points, and the scale.
3. Ten stars or more between magnitudes 1 and 4: a zero point, a term for the height above the horizon, a term for the colour. Each star is told from the others
   in turn; a picture in which they scatter by more than 0.1 mag had clouds and is thrown away before the station is looked at.
4. The sum over the trail → V, outside the air.
5. Distance, phase and the share of the Sun from the trajectory as it was published after the pass. Only pictures in the whole Sun.

## The trial: one pass

It may go on if all three hold:

- stars told from the others: 0.10 mag r.m.s. or less;
- the swept star against the star at rest: 0.10 mag or less;
- neighbouring pictures of the station about a smooth curve: 0.10 mag r.m.s. or less.

If one fails, the cause is looked for and one more pass is tried. If that fails too, this camera does not do it, and the way is closed.

## The measurement: ten passes and ten

- Every pass that the weather and the observer allow is taken, none for its brightness: whoever goes out only for the splendid ones measures
  a brighter station.
- Where a pass belongs is settled before it is taken: even days of the month (UTC) make the law, odd days test it.
- A pass is one measurement, however many pictures it has.
- After the first ten of the even days: if the passes scatter by more than 0.7 mag about the line, phase alone does not tell the brightness. That ends it;
  only the range may then be told.
- The law is accepted if, of ten passes of the odd days, the mean is within 0.3 mag of it, five or more fall into the interval of 68 % and eight
  or more into that of 95 %.

With ten passes this is a weak test, and that has to be said with the result: a right law passes the two counts some 93 times in 100, one
with intervals half as wide as they should be still up to 31. Later passes are added to the test and never to the law alone.

The station changes: new arrays, ships that come and go. The dates stand with the numbers, and a law is for the station of those dates.

## What is kept

One line for each picture: day, phase, distance, height above the horizon, V, its error, the colour, the number of stars. Not the time and not the place: with the
orbit they would tell where the observer lives. Others can send the same table once the trial has held; each camera makes its own.
