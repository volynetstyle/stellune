# What can witness for the aerosol (2026-12-23)

A map of the evidence, not a result. No sky was computed, no form of the aerosol is preferred, no gate is frozen.

Marks: **[read]** the primary source or the data themselves were read; **[abstract]** only an abstract, a catalogue page or an excerpt; **[memory]** not checked.

## Four things found

1. **No calibrated spectral sky with a known aerosol and a stated accuracy was found.** Chilbolton, 17 June 2006, looked like one and is not: its description, now read, speaks of no calibration (below). What is left for the spectrum is Berlin, whose accuracy is not stated.
2. **AERONET serves the raw radiances of the sky, for hundreds of sites, in every kind of air.** A form driven by the direct Sun alone can be asked to predict them, on sites it has never seen. One scan, the principal plane, does not enter an inversion either.
3. **The twilight hold-out is usable, as curves and statistics, not as spectra.** Lee and Hernández-Andrés 2003 is now read in full. It prints chromaticity curves of named evenings, and for every one checked AERONET measured the depth the same day 31 to 41 km away.
4. **5 % is one standard deviation of the instrument, not its limit.** As a maximum against nature it would reject a true description.

## The data

| | measures | access and terms | accuracy | spectrum | directions |
|---|---|---|---|---|---|
| **AERONET, direct Sun**, v3 [read] | depth of the column | open; no licence text, a [request](https://aeronet.gsfc.nasa.gov/new_web/data_usage.html): consult the site's PI, offer authorship where the data are a principal part | 0.01 to 0.02, the greater in the UV; the error is the calibration over the air mass ([Giles 2019](https://doi.org/10.5194/amt-12-169-2019)) | 340 to 1640 nm; in the visible 380, 440, 500, 675 | the Sun |
| **AERONET, almucantar and hybrid** [read] | radiance of the sky | as above; `print_web_data_raw_sky_v3`, raw and unscreened, sometimes before the final calibration | lamp under 3 % (Giles); 5 % assumed with the solar spectrum ([Sinyuk 2020](https://doi.org/10.5194/amt-13-3375-2020)) | 440, 675, 870, 1020; newer also 380, 500, 1640 | from 3° (some 2°) of azimuth from the Sun to 180° |
| **AERONET, principal plane** [read] | the same, through the zenith | as above; switched off on the newest model T | the same lamp; no symmetry, so clouds are harder to find | 440 to 1020, some 1640 | 2 to 150° from the Sun |
| **AERONET, inversions**, v3 [read] | sizes (22 radii, 0.05 to 15 µm), refractive index, albedo, phase function at 83 angles | as above | own estimate `U27`, given per retrieval | at the scan's wavelengths | whole column, no heights |
| **NCAVEO 2006**, Chilbolton [read: description; not the data] | readings of a spectrometer over the sky, unit not stated | [CEDA](https://catalogue.ceda.ac.uk/uuid/d1880f3e928c223596160940f9b14582), account. **Two terms that disagree**: the catalogue says Open Government Licence 3, the description says non-commercial work of the NCAVEO network and to contact the PI | **none; no calibration described** | 340 to 1026 nm, 2048 points | 18° by 30°, aperture not stated, one day |
| **SKYSPECTRA**, Berlin [read: tables] | spectra of sky patches | [Zenodo](https://doi.org/10.5281/zenodo.8147546), **CC BY-NC-ND 4.0** | none stated | 360 to 800 nm, 1 nm | aperture 10°; **the Sun's surroundings are missing** (overexposed); Sun above 15°. Four clear dates of 2015 |
| **Kider 2014**, Cornell [read] | spectra of the whole sky | [GitHub](https://github.com/spectralskylight/sky-measurements-2014), Apache 2.0 | **no radiometric figure**; pointing 0.5° | 350 to 2500 nm, about 1.4 nm in the visible | 81, aperture 1° or 8°, 3 min a scan |
| **SAM**, Masdar, and others [read] | the Sun's profile and aureole | figures in the [paper](https://doi.org/10.5194/amt-8-5099-2015); the maker's site not checked | aureole 5 to 15 % | 670 nm only | disc to about 8° |
| **Sky Brightness Monitor**, Mauna Loa 2006–07 [read] | the aureole at 1.54° | [preprint](https://arxiv.org/abs/2603.09196); where the data are is not said | about 10 %; AERONET's continuation agrees within 25 % | 4 bands | one ring, very clean air |
| **ACTRIS/EARLINET** [read: licence] | extinction and backscatter by height | CC BY 4.0 | errors given with each profile | 355, 532, 1064 nm | upwards |
| **MPLNET** [read: policy] | the same | open; as AERONET, authorship asked for | not read | one wavelength | upwards |
| **Lee and Hernández-Andrés 2003** [read] | spectra of about 100 clear twilights, 1998 to 2001, four sites | paper: [DTIC ADA526105](https://apps.dtic.mil/sti/tr/pdf/ADA526105.pdf), public release; copyright Optical Society of America. The spectra are not published: curves in figures, statistics in Table 2 | radiance 4 %, 2 nm, x and y within 0.001 (the maker's figures, for illuminant A) | 380 to 780 nm, 4 nm | 1° aperture, 20° above the Sun's azimuth, every 30 s; some at 45°, at the zenith, and of the horizontal irradiance |
| **ResPan**, twilight zenith [read] | spectra | "not publicly accessible" ([Mukherjee 2025](https://doi.org/10.3390/rs17122071), whose text is CC BY) | calibrated by lamp | 310 to 1100 nm | zenith |
| **Twilight photographs**, [Saito 2015](https://doi.org/10.5194/amt-8-4295-2015) [read in part] | relative brightness and colour | paper CC BY 3.0; data not found | 5 % in colour ratios, 10 % in brightness | three wide bands | whole sky |
| **Patat**, Paranal | extinction; twilight zenith | already in `spec/validation.md` | as there | as there | zenith |

Set aside: Spitschan 2016, irradiance and not radiance. Ugolnikov and Maslov, polarization near Moscow: data not found. Pandora (PGN): the old open service is retired; whether calibrated twilight spectra can be had from the new portal is not settled.

### Why Chilbolton falls

An earlier version of this map called 17 June 2006 the best day, on the strength of the catalogue page. The description (E. Rockall, 26 September 2008) says otherwise:

- **No calibration, no unit, no dark reading, no aperture, no uncertainty is mentioned.**
- Its only figure shows spectra cut off flat a little above 4000, with a floor of about 100 where there is no light. **Hypothesis, not established:** raw counts of a 12-bit converter (4095), with the dark signal still in them. The text does not say so.
- **The Sun's surroundings are not resolved.** The "scan round the Sun" is one plane with the same step of 18°, so the nearest point may be 9° from the Sun.
- The azimuth was turned by hand, from magnetic north.

What could still be had: at one wavelength, the ratio of two directions, in which the response cancels. That is a second instrument for the angle, on one day. It is not needed while AERONET has thousands. The data are not to be fetched now. AERONET's own scans of that day are good, but no better than those of other days.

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
| NCAVEO, AERONET | in angle only | readings without a calibration have no scale; tied to AERONET's radiances they would no longer be independent |
| **forms driven by the direct Sun, radiances of the sky at unseen sites** | **yes, in angle and scale** | the depth comes from the Sun, the radiance from a lamp; no inversion of that site takes part. Four bands |
| **SKYSPECTRA Berlin, AERONET Berlin_FUB** | **yes** | about 6 km apart |
| **Lee, AERONET GSFC** | **yes** | other instrument, other people; but the depth is of another place, and the reddening happens elsewhere still (see below) |
| Kider, any depth | none to be had | no AERONET site of level 2 that day between 41 and 44° N, 74 and 79° W |

So the angle and the scale can be tested in four bands, over all kinds of air, with AERONET alone, if the constants of the forms come from other sites. The spectrum between the bands, and with it the colour, has only Berlin.

Clear days at Berlin with a depth of level 2: 8 March (0.057 at 500 nm) and 30 September 2015 (0.064). For 4 June and 3 December there is none.

## The three levels, and who can judge each

| level | question | judge | cannot be judged by |
|---|---|---|---|
| **Microphysics** | do the particles act on light rightly? | a published reference solution for spheres and for spheroids | any sky |
| **Compression** | how few numbers give the same optics and the same sky? | the full description of AERONET, through our own transport | nature: agreement says only that nothing was lost |
| **Nature** | is the sky so described the real one? | radiances at unseen sites and principal planes (angle, scale); Berlin (spectrum); many twilights (statistics) | the scans the inversion was fitted to |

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

So near the Sun, where the aerosol's light rules, clean air cannot test 5 %: depth times air mass must be at least 0.2. The two days of Berlin reach it only with a low Sun; AERONET's days can be chosen by it.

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
- **AERONET cannot judge colour.** Its four visible bands give 0.001 with a high Sun, but 0.007 at air mass 5, since there is nothing between 500 and 675 nm, where ozone absorbs. Colour needs Berlin or Kider.

**Kider's aureole** (+31 to +46 %, `spec/validation.md`) is weaker evidence than it looked: no depth for that day, no radiometric uncertainty, pointing worth 4 % at 10°. It remains a regression and a hint.

All of this is physical light, before the eye.

## Twilight and the purple light

Lee and Hernández-Andrés, read in full (Applied Optics 42, 445). What they **measured** and what they **modelled** weigh differently.

Measured:

- The ordinary purple light 20° above the Sun's azimuth, 35 evenings (their Table 2). Sun's altitude, unrefracted: start -1.41 ± 0.93°, purest -3.89 ± 0.71°, end -7.37 ± 0.56°.
- The colour differs much from day to day. The greatest change of all lies between two adjacent evenings, 2 and 3 May 2000.
- On three evenings compared with a satellite (HALOE), the one **without** purple light had the **most** stratospheric aerosol, and the reddest had the least. Three evenings, and a surface area of droplets, not an extinction.
- Every clear evening without it had clouds somewhere towards the Sun, even hundreds of kilometres away.

Modelled, with LOWTRAN 7 and one rural aerosol:

- The red comes from sunlight that has crossed the **troposphere**. The stratosphere alone yellows light at most.
- The stratosphere is needed as the screen that sends this light down. That the scatterers are there matters more than how they lie in height.
- A turbid troposphere makes the purple redder; thin cirrus sharpens its start.

They did not measure the aerosol of the troposphere. LOWTRAN is an old band model, and its account of the light scattered many times in the Earth's shadow is not a reference **[memory]**.

**So for us:**

1. The comment at `src/physics/atmosphere.ts:9`, that the background layer "makes the purple light", names the screen and leaves out the source of the red. By this paper it is wrong as an explanation. The layer itself is not refuted.
2. **One evening cannot be a test of one column.** At a Sun of -4.5° the light grazes the ground some 500 km away. The depth at the observer does not tell the air there. A single miss would prove nothing, and neither would a single hit.
3. What can be tested: the order of the colours, the Sun's altitudes above, and the spread over many evenings for a plausible spread of depths.
4. The hold-out is no longer unseen: these numbers are now known to us. It stays a hold-out in the sense that no form may be chosen or tuned by it.

The depths of AERONET's GSFC on the evenings with printed curves (daily means, level 2):

| evening | site | purple light | depth at 500 nm | exponent |
|---|---|---|---|---|
| 12 November 1998 | Annapolis | none; cirrus towards the Sun | 0.057 | 1.88 |
| 29 December 1999 | Owings | vivid | 0.077 | 1.95 |
| 31 December 1999 | Owings | redder | 0.161 | 1.92 |
| 2 May 2000 | Owings | one of the two extremes | 0.116 | 1.65 |
| 3 May 2000 | Owings | the other extreme | 0.161 | 1.46 |
| 24 May 2000 | Owings | typical; its spectrum is printed | 0.233 | 1.73 |

No conclusion is drawn from six evenings. The figures are scans about 950 pixels wide; nothing has been digitised yet.

Volz (1964, 1965) and Dave and Mateer (1968), as told by Saito, give the purple light to the stratosphere after the eruption of Agung. That is other air, and no contradiction.

## What may be kept in this repository

It is public.

- Kider: with its licence. ACTRIS: with attribution.
- NCAVEO: nothing, until its two terms are reconciled by the archive or the PI.
- **SKYSPECTRA: neither the data nor anything derived from them that could replace them.** Read by a script, used only as a check. Whether use in a product is "non-commercial" is not for us to guess: no constant of Stellune may come from it.
- AERONET, MPLNET: scripts and checksums, not copies; the sites' PIs named.

## What is missing

1. The spectra behind Lee's figures. Only the authors have them.
2. A calibrated spectral sky, with its uncertainty, on a day of known and not too small depth. Berlin's authors may know the accuracy of theirs.
3. A twilight whose radiances and heights are both open. Without it the heights (A4, A5) can be tested only through the statistics of Lee.
4. The noise floor of the photometers.
5. Dust, smoke and sea air with an independent spectral sky: none found. For these kinds the angle and the scale can be tested in four bands, the colour not.

## Where the numbers of this file come from

`evidence/evenness.py` (the left and right of a scan) and `evidence/colour.py` (errors in u'v' and in depth). Neither knows Stellune's atmosphere. The scans: `print_web_data_raw_sky_v3?site=Granada&year=2017&month=7&day=1&year2=2017&month2=7&day2=8&ALM00=1&AVG=10&if_no_html=1`, and `GSFC`, 15 to 22 September 2014.
