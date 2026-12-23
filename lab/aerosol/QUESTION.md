# What is the least that has to be known of the aerosol? (2026-12-23, DRAFT, nothing computed)

> What is the smallest physical description of aerosol that gives the variety of the real sky without special effects?

Not frozen. The user accepted 5 % and 0.004 as **working** thresholds and asked for the sources first: [EVIDENCE.md](EVIDENCE.md). The ladder and the gates are frozen after it, not before. No renderer code belongs to this question.

## What Stellune has now

Three layers in height, each with its optical depth: boundary layer 0.08 (exponential, 1.2 km), free troposphere 0.013 (OPAC), stratosphere 0.006 (Gaussian at 20 km). `?aod` changes the first one only.

**The particles are the same in all three**: one Ångström exponent 1.3, one albedo 0.93, one asymmetry 0.72, the last two without colour, one Cornette-Shanks lobe. So dust, smoke, sea salt and volcanic droplets differ in amount and never in kind.

What is known against it:

- The aureole of a measured clear sky, 10 to 30 degrees from the Sun, comes out 31 to 46 % too bright (Kider, `spec/validation.md`). The transport agrees with DISORT within 3.5 %, so the particles are the suspect. The day's aerosol was not measured.
- `src/physics/atmosphere.ts` says that the stratospheric layer makes the purple light of twilight. Lee and Hernández-Andrés (2003, read in full) find it needed as a screen, while the red comes from sunlight that has crossed the troposphere far beyond the horizon. The comment is wrong as an explanation; the details are in [EVIDENCE.md](EVIDENCE.md).
- For the direct light of the Moon the depth of the aerosol is the first factor and is weather (`lab/moon-colour`).

## Three levels, never to be mixed

1. **Microphysics.** Do the particles act on light rightly? The judge is a reference solution.
2. **Compression.** Take a full description as the truth: size distribution, refractive index, layers in height. How few numbers give the same optics and the same sky? The judge is our own transport. It says nothing about nature.
3. **Nature.** Does the sky so described agree with a measured one? The judge is a measurement that had no part in the description.

Each has its own error, written down apart. Agreement with the full theory of Mie is no evidence about real particles.

## Forms, cheapest first

| | free numbers of a day | what it adds |
|---|---|---|
| A0 | 1: depth | as now |
| A1 | 2: + Ångström exponent | colour of the extinction; the phase function unchanged |
| A2 | 2: depth of a fine and of a coarse kind | colour, aureole and backscatter follow from the particles together |
| A3 | 3: + absorption of the fine kind | smoke and towns against clean air |
| A4 | 4: + depth of the stratosphere, of its own kind | volcanoes, deep twilight |
| A5 | 5: + height of the boundary layer | where in the air the particles are |

A richer form is taken only if the cheaper one fails. A1 against A2 is the heart of it: both have two numbers and both fit the direct Sun equally, so only the angles of the sky can decide. **Neither is favoured in advance.** The kinds of A2 are global constants, found once on the training sites, as the
one Hapke law was for the Moon. No term may name a sunset, a purple light or a place.

## Witnesses

In [EVIDENCE.md](EVIDENCE.md), with their terms, accuracy and dependence on each other. Twilight stays the hold-out: no form is chosen or fitted by it, and it asks for the heights that a daytime column does not know. It is judged over many evenings, never by one: the air that reddens the light is some 500 km away.

## Gates, working and not frozen

All on physical light, before the eye. The eye is not touched, and an error of display is never counted as an error of light.

- Working numbers: 5 % in radiance, 0.004 in u'v'. They are two gates, not one: 5 % in each band does not ensure 0.004.
- Compression: 95th percentile, the maximum reported beside it.
- Nature: the difference in units of the total uncertainty (instrument, depth of the day, pointing, unevenness of the sky), and not worse than A0 in any class of air.
- The Sun's surroundings are judged alone, ring by ring. A good mean over the sky does not excuse them.
- Dark parts: relative error above a floor, absolute below it. The floor is not known yet.

## What would stop it

- A form and its rival cannot be told apart by any witness we have: then the cheaper one, and it is said so.
- The inversions of dust need particles that are not spheres: Mie's theory fails there, and AERONET's own spheroid kernels are the way, or dust is left out by name.
- If A5 fails too, the aerosol does not collapse as the Moon did. That is an answer.

## Not in it

Clouds, fog and humidity as a process, a live feed of the weather, a season of ozone, airglow, refraction, Venus by day, the eye. Also what a day's numbers should be when nobody has measured them: that is a climatology, and a separate question.

## Next

All sources that can be had have been read. What is left is to rewrite this file as a pre-registration (the ladder, the split of sites and days, the gates) and to freeze it. Two limits to accept with it:

- Against nature, angle and scale are judged in AERONET's four visible bands, on sites that gave no constants. **The colour of the day's sky has one independent witness, Berlin, of unstated accuracy**, so 0.004 can be a gate of compression but not yet of nature.
- The twilight is judged by its statistics.
