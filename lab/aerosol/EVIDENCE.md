# What can witness for the aerosol (2026-12-23)

A map of the evidence, not a result. No sky was computed, no form of the aerosol is preferred, no gate is frozen.

Marks: **[read]** the primary source or the data themselves were read; **[abstract]** only an abstract, a catalogue page or an excerpt; **[memory]** not checked.

## Four things found

1. **One day has nearly everything: Chilbolton, 17 June 2006.** A spectral scan of the whole sky (400 to 1000 nm, with a separate scan round the Sun) by an instrument that is not AERONET's; and on the same site AERONET's direct Sun, 12 almucantars, 11 principal planes and two inversions of quality level 2, both of the evening. Aerosol depth 0.20 at 500 nm, Ångström exponent 1.70. The scan needs a CEDA account, and its catalogue page says of its quality "mostly unknown".
2. **AERONET serves the raw radiances of the sky, and one of its scans never enters an inversion**: the principal plane. The angles are new to the inversion; the scale is not, for it is the same instrument and the same lamp.
3. **No open twilight radiances with a known aerosol were found.** The hold-out exists so far as a paper that we have not read in full.
4. **5 % is one standard deviation of the instrument, not its limit.** As a maximum against nature it would reject a true description.

## The data

| | measures | access and terms | accuracy | spectrum | directions |
|---|---|---|---|---|---|
| **AERONET, direct Sun**, v3 [read] | depth of the column | open; no licence text, a [request](https://aeronet.gsfc.nasa.gov/new_web/data_usage.html): consult the site's PI, offer authorship where the data are a principal part | 0.01 to 0.02, the greater in the UV; the error is the calibration over the air mass ([Giles 2019](https://doi.org/10.5194/amt-12-169-2019)) | 340 to 1640 nm; in the visible 380, 440, 500, 675 | the Sun |
| **AERONET, almucantar and hybrid** [read] | radiance of the sky | as above; `print_web_data_raw_sky_v3`, raw and unscreened, sometimes before the final calibration | lamp under 3 % (Giles); 5 % assumed with the solar spectrum ([Sinyuk 2020](https://doi.org/10.5194/amt-13-3375-2020)) | 440, 675, 870, 1020; newer also 380, 500, 1640 | from 3° (some 2°) of azimuth from the Sun to 180° |
| **AERONET, principal plane** [read] | the same, through the zenith | as above; switched off on the newest model T | the same lamp; no symmetry, so clouds are harder to find | 440 to 1020, some 1640 | 2 to 150° from the Sun |
| **AERONET, inversions**, v3 [read] | sizes (22 radii, 0.05 to 15 µm), refractive index, albedo, phase function at 83 angles | as above | own estimate `U27`, given per retrieval | at the scan's wavelengths | whole column, no heights |
| **NCAVEO 2006**, Chilbolton [abstract] | spectra of the whole sky and of the Sun's surroundings | [CEDA](https://catalogue.ceda.ac.uk/uuid/d1880f3e928c223596160940f9b14582), free account, Open Government Licence 3 | "mostly unknown"; details in a PDF behind the account | 400 to 1000 nm | 18° by 30°, one day |
| **SKYSPECTRA**, Berlin [read: tables] | spectra of sky patches | [Zenodo](https://doi.org/10.5281/zenodo.8147546), **CC BY-NC-ND 4.0** | none stated | 360 to 800 nm, 1 nm | aperture 10°; **the Sun's surroundings are missing** (overexposed); Sun above 15°. Four clear dates of 2015 |
| **Kider 2014**, Cornell [read] | spectra of the whole sky | [GitHub](https://github.com/spectralskylight/sky-measurements-2014), Apache 2.0 | **no radiometric figure**; pointing 0.5° | 350 to 2500 nm, about 1.4 nm in the visible | 81, aperture 1° or 8°, 3 min a scan |
| **SAM**, Masdar, and others [read] | the Sun's profile and aureole | figures in the [paper](https://doi.org/10.5194/amt-8-5099-2015); the maker's site not checked | aureole 5 to 15 % | 670 nm only | disc to about 8° |
| **Sky Brightness Monitor**, Mauna Loa 2006–07 [read] | the aureole at 1.54° | [preprint](https://arxiv.org/abs/2603.09196); where the data are is not said | about 10 %; AERONET's continuation agrees within 25 % | 4 bands | one ring, very clean air |
| **ACTRIS/EARLINET** [read: licence] | extinction and backscatter by height | CC BY 4.0 | errors given with each profile | 355, 532, 1064 nm | upwards |
| **MPLNET** [read: policy] | the same | open; as AERONET, authorship asked for | not read | one wavelength | upwards |
| **Lee and Hernández-Andrés 2003** [abstract] | spectra of about 100 clear twilights, four sites | paper closed; data not found | unknown | unknown | unknown |
| **ResPan**, twilight zenith [read] | spectra | "not publicly accessible" ([Mukherjee 2025](https://doi.org/10.3390/rs17122071), whose text is CC BY) | calibrated by lamp | 310 to 1100 nm | zenith |
| **Twilight photographs**, [Saito 2015](https://doi.org/10.5194/amt-8-4295-2015) [read in part] | relative brightness and colour | paper CC BY 3.0; data not found | 5 % in colour ratios, 10 % in brightness | three wide bands | whole sky |
| **Patat**, Paranal | extinction; twilight zenith | already in `spec/validation.md` | as there | as there | zenith |

Set aside: Spitschan 2016, irradiance and not radiance. Ugolnikov and Maslov, polarization near Moscow: data not found. Pandora (PGN): the old open service is retired; whether calibrated twilight spectra can be had from the new portal is not settled.

## Which of them are really independent

Two sets are independent when no error of the first can reach the second.

| pair | independent? | why |
|---|---|---|
| direct Sun, inversion | **no** | the depth is an input of the inversion |
| almucantar, inversion | **no** | the inversion is a fit to it |
| **principal plane, inversion** | **in angle yes, in scale no** | not an input; the same instrument and lamp, so a scale error of 3 % passes through both |
| hybrid scan, inversion of an almucantar of the same hour | the same | each is inverted by itself; for the model T, which has no principal plane |
| direct Sun, radiance of the sky | mostly | the Sun is calibrated by comparison with a master, the sky by a lamp; the head is shared |
| heights within the inversion | not from lidar at the site | taken from MERRA-2, which itself assimilates AERONET's depths |
| **MPLNET, AERONET** | **shape yes, amount no** | its extinction is scaled to AERONET's depth |
| EARLINET, AERONET | by product | Raman extinction is its own; products combined with a photometer are not |
| SAM or Mauna Loa, AERONET | the instrument yes | but the published comparisons use AERONET's inversion as the model |
| **NCAVEO, AERONET** | **yes** | another instrument, another calibration, the same day and place |
| **SKYSPECTRA Berlin, AERONET Berlin_FUB** | **yes** | about 6 km apart |
| Kider, any depth | none to be had | no AERONET site of level 2 that day between 41 and 44° N, 74 and 79° W |

So AERONET against AERONET can show that a form is right in angle. Only NCAVEO and Berlin can show that it is right in scale and in spectrum.

Clear days at Berlin with a depth of level 2: 8 March (0.057 at 500 nm) and 30 September 2015 (0.064). For 4 June and 3 December there is none.

## The three levels, and who can judge each

| level | question | judge | cannot be judged by |
|---|---|---|---|
| **Microphysics** | do the particles act on light rightly? | a published reference solution for spheres and for spheroids | any sky |
| **Compression** | how few numbers give the same optics and the same sky? | the full description of AERONET, through our own transport | nature: agreement says only that nothing was lost |
| **Nature** | is the sky so described the real one? | principal planes (angle); NCAVEO, Berlin (scale, spectrum); a twilight (heights) | the scans the inversion was fitted to |

An error is written down at the level where it arises. A failure of the third with the first two passed is a fault of the description of that day's air, not of the particles.

## The fork at two numbers

Depth and Ångström exponent, against depths of a fine and of a coarse kind. Both fit the direct Sun equally well **by construction**: two depths can be turned into a depth and an exponent. So the direct Sun cannot decide between them. What can: the sky at 3 to 20° from the Sun and beyond 120°, for days of the same depth and exponent. That is in the almucantars and principal planes. Neither is favoured here.

The refractive index and the sizes of the two kinds will be constants found on some sites. AERONET warns that its own split into fine and coarse assumes one refractive index for all sizes, and advises against using the albedo of each mode by itself.

## What this says of 5 % and 0.004

They stay working numbers.

**Maximum, RMS or 95th percentile?** It depends on the level.

- Compression has no instrument in it. A 95th percentile of 5 %, with the maximum reported beside it, is meaningful.
- Against nature, 5 % is the instrument's own standard deviation: AERONET inverts with that figure. The difference has to be read in units of the total uncertainty, not in per cent.

**Is the state of the air known well enough?** At noon the depth is known to 0.01. As a share of the light scattered once by the aerosol (arithmetic, 0.01 / air mass / depth):

| depth | air mass 1 | 2 | 4 |
|---|---|---|---|
| 0.05 | 20 % | 10 % | 5 % |
| 0.08, Stellune's default layer | 13 % | 6 % | 3 % |
| 0.15 | 7 % | 3 % | 2 % |
| 0.30 | 3 % | 2 % | 1 % |

So near the Sun, where the aerosol's light rules, clean air cannot test 5 %: depth times air mass must be at least 0.2. Chilbolton reaches it all day at 500 nm and shorter, at 675 nm (depth 0.12) only above air mass 1.7; the two days of Berlin only with a low Sun.

**How even is a real clear sky?** The left and right halves of an almucantar should be equal. Median and 95th percentile of their difference, one week a site; only scans with nine tenths of the pairs within 20 %, so the tail is cut by the choice itself:

| | scans kept | 3 to 6° | 7 to 30° | 35 to 160° |
|---|---|---|---|---|
| Granada, July 2017, 440 nm | 551 of 616, all bands | 1.3, 3.9 % | 1.2, 4.3 % | 2.9, 8.2 % |
| the same, 675 nm | | 1.6, 5.6 % | 2.2, 7.1 % | 4.0, 13.5 % |
| GSFC, September 2014, 440 nm | 149 of 529, all bands | 3.0, 9.3 % | 2.7, 10.2 % | 1.4, 11.6 % |

Our air is the same in all azimuths, so no form of the aerosol can pass below this. A maximum of 5 % is out of reach at 675 nm even at Granada.

**The dark parts.** A relative error grows without meaning where there is little light, and the raw files give no noise per reading. Proposal: relative error above a floor, absolute below it; the floor is to come from the instruments' noise, which has not been found yet.

**The aureole apart.** Yes, and for a second reason: the pointing. In a scan from GSFC at 675 nm the radiance falls by 17 % between 3 and 3.5°, and by about 4 % per half degree at 10 to 12°. Kider's pointing is good to 0.5°. Rings, each judged alone: 3 to 6°, 6 to 20°, 20 to 60°, 60 to 120°, beyond 120°. Nothing nearer than 3°: there AERONET's inversion has no data either.

**Colour.** Estimated on three stand-in smooth spectra, not on a model of the sky:

- A tilt of 8 to 10 % between 440 and 675 nm makes 0.004 in u'v'. A lamp's tilt of 3 % makes 0.0015. So 0.004 is above a good instrument's own error, if that error is smooth.
- Errors of 5 % independent in each 25 nm band make 0.003 in the median and 0.006 to 0.008 in the 95th percentile. So 5 % in each band does not ensure 0.004: the two are different gates.
- **AERONET cannot judge colour.** Its four visible bands give 0.001 with a high Sun, but 0.007 at air mass 5, since there is nothing between 500 and 675 nm, where ozone absorbs. Colour needs NCAVEO, Berlin or Kider.

**Kider's aureole** (+31 to +46 %, `spec/validation.md`) is weaker evidence than it looked: no depth for that day, no radiometric uncertainty, pointing worth 4 % at 10°. It remains a regression and a hint.

All of this is physical light, before the eye.

## Twilight and the purple light

**No hypothesis is formed here.** Lee and Hernández-Andrés have not been read: the paper is closed at the publisher, the public copy at DTIC refuses automated requests, and the authors' server shows a certificate that is not its own. None of these was bypassed.

What others say, noted only so that it is not mistaken for a conclusion: Volz (1964, 1965) and Dave and Mateer (1968), as told by Saito, give the purple light to the stratospheric aerosol, after the eruption of Agung. The abstract of Lee says that the ordinary stratospheric background alone is not enough. These speak of different air. The comment at `src/physics/atmosphere.ts:9` claims it of the background, and has no source.

## What may be kept in this repository

It is public.

- Kider: with its licence. ACTRIS and NCAVEO: with attribution.
- **SKYSPECTRA: neither the data nor anything derived from them that could replace them.** Read by a script, used only as a check. Whether use in a product is "non-commercial" is not for us to guess: no constant of Stellune may come from it.
- AERONET, MPLNET: scripts and checksums, not copies; the sites' PIs named.

## What is missing

1. The paper of Lee and Hernández-Andrés.
2. The NCAVEO scan with its PDF. **Until its calibration is read, the best day of this map is a promise.** One day cannot be both a training and a test day: it is a test.
3. A twilight whose radiances and heights are both open. Without it the stratosphere and the heights (A4, A5) can be compressed, but not proved.
4. The noise floor of the photometers.
5. Dust, smoke and sea air with an independent spectral sky: none found. For these kinds only the angle can be tested.

## Where the numbers of this file come from

`evidence/evenness.py` (the left and right of a scan) and `evidence/colour.py` (errors in u'v' and in depth). Neither knows Stellune's atmosphere. The scans: `print_web_data_raw_sky_v3?site=Granada&year=2017&month=7&day=1&year2=2017&month2=7&day2=8&ALM00=1&AVG=10&if_no_html=1`, and `GSFC`, 15 to 22 September 2014.
