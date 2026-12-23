# What is the least that has to be known of the aerosol? (2026-12-23, DRAFT, nothing computed)

> What is the smallest physical description of aerosol that gives the variety of the real sky without special effects?

Not frozen. The gates, the split of the data and the forms below wait for the user's word. No renderer code belongs to this question.

## What Stellune has now

Three layers in height, each with its optical depth: boundary layer 0.08 (exponential, 1.2 km), free troposphere 0.013 (OPAC), stratosphere 0.006 (Gaussian at 20 km). `?aod` changes the first one only.

**The particles are the same in all three**: one Ångström exponent 1.3, one albedo 0.93, one asymmetry 0.72, the last two without colour, one Cornette-Shanks lobe. So dust, smoke, sea salt and volcanic droplets differ in amount and never in kind.

What is known against it:

- The aureole of a measured clear sky, 10 to 30 degrees from the Sun, comes out 31 to 46 % too bright (Kider, `spec/validation.md`). The transport agrees with DISORT within 3.5 %, so the particles are the suspect. The day's aerosol was not measured.
- `src/physics/atmosphere.ts` says that the stratospheric layer makes the purple light of twilight. Lee and Hernández-Andrés (2003, Applied Optics 42, 445), with about 100 clear twilights measured at four sites, find that background
  stratospheric aerosol alone does not redden enough, and that both troposphere and stratosphere are needed. Read so far in the abstract only. The comment is to be checked, not believed.
- For the direct light of the Moon the depth of the aerosol is the first factor and is weather (`lab/moon-colour`).

## Two questions, never to be mixed

1. **Compression.** Take a full description as the truth: size distribution, refractive index, layers in height. How few numbers give the same sky? The judge is our own transport. It says nothing about nature.
2. **Nature.** Does the sky so described agree with a measured one? The judge is a measurement that had no part in the description.

An answer to the first is not evidence for the second.

## Forms, cheapest first

| | free numbers of a day | what it adds |
|---|---|---|
| A0 | 1: depth | as now |
| A1 | 2: + Ångström exponent | colour of the extinction; the phase function unchanged |
| A2 | 2: depth of a fine and of a coarse kind | colour, aureole and backscatter follow from the particles together |
| A3 | 3: + absorption of the fine kind | smoke and towns against clean air |
| A4 | 4: + depth of the stratosphere, of its own kind | volcanoes, deep twilight |
| A5 | 5: + height of the boundary layer | where in the air the particles are |

A richer form is taken only if the cheaper one fails. A1 against A2 is the heart of it: both have two numbers, and only in A2 are they properties of matter. The kinds of A2 are global constants, found once on the training sites, as the
one Hapke law was for the Moon. No term may name a sunset, a purple light or a place.

## Witnesses

| | for | what is wrong with it |
|---|---|---|
| AERONET inversions, version 3 | the truth of question 1: size distribution, refractive index, many sites and years | **retrieved from the sky's radiance, so they cannot be proved by it.** By day; one column, no heights. Of the visible only 440 and 675 nm at most sites |
| AERONET radiances of the sky | question 2, only in scans that the inversion did not use | about 5 % (a second-hand figure; the primary source is Sinyuk et al. 2020) |
| Kider et al. 2014 | question 2, all visible bands, 80 directions | already seen, one day, its aerosol unknown. A regression, not a test |
| Twilights of Lee and Hernández-Andrés | **the hold-out**: purple light, belt of Venus | whether the spectra can be had is unknown; figures at worst. Heights of the aerosol were partly unmeasured |
| Paranal, extinction and twilight | clean air, already passed by A0 | passes nearly anything; a guard |

Twilight is the hold-out because no form is fitted to it and it asks for the thing that a daytime column does not know: the heights.

## Gates, proposed

Before the eye, on physical light. The eye is not touched.

- **Question 1.** Against the full description, over directions, bands and Sun altitudes from 60 to -9 degrees: luminance within 5 % (95th percentile), colour within 0.004 in u'v' (95th), on sites not used to find the kinds. By day and in twilight apart.
- **Question 2.** The difference from the measured sky stays within the measurement's own error for two thirds of the directions, and is not worse than A0 in any class of air (clean, town, smoke, dust, sea).
- Both numbers of the first are borrowed: 5 % from the error of AERONET, 0.004 from `eye.colour`. **Whether they are the right ones is the first thing to settle.**

## What would stop it

- A form and its rival cannot be told apart by any witness we have: then the cheaper one, and it is said so.
- The inversions of dust need particles that are not spheres: Mie's theory fails there, and AERONET's own spheroid kernels are the way, or dust is left out by name.
- If A5 fails too, the aerosol does not collapse as the Moon did. That is an answer.

## Not in it

Clouds, fog and humidity as a process, a live feed of the weather, a season of ozone, airglow, refraction, Venus by day, the eye. Also what a day's numbers should be when nobody has measured them: that is a climatology, and a separate question.

## First step, once this is accepted

Cheap and without the GPU: which of the witnesses can really be had, and with which licence; the primary sources read; then this file rewritten as a pre-registration and frozen.
