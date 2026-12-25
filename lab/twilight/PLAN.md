# Twilight and the horizon: a reference, and what straight sunrays cost

Approved by the user on 24 December 2026, before anything was run: one run in CI after K2's verdict, with the gates below. They are not moved
after a result.

## Question

Does the program light and colour the twilight sky rightly in all directions, and how much of its error comes from sunrays that do not bend?

`skymap.wgsl` and `lut.wgsl` light the air by straight rays. The Sun's disc and the ground under the observer (`adapt.wgsl`) are lit with
refraction. Away from the zenith, and below 25° in daylight, the program's sky has not been checked against anything.

What the answer can change: the path to the Sun in the tables of the sky, the number of orders of scattering, the steps of the tables.
If it can change none of these, the study ends.

## Reference

Random walks backwards from the eye in a round atmosphere without polarisation, as the program has it: `walks.py`, made from
`lab/aerosol/tools/walk.py`. The Sun's light at every meeting is taken from a table (`sunlight.py`) made in three ways: straight rays; bent rays;
bent rays without their spreading. All of them see the same random paths, so their ratio is known far better than either.

Bending changes sunlight twice. The ray takes another, mostly higher way. And neighbouring rays spread, which is the flattening of the setting
Sun and takes light away. Leaving out the second makes a sky that is too bright.

## Steps

| | What | Gate |
|---|---|---|
| 1 | The rays themselves (`check.py rays`). In air that does not dim, the light through a vertical line equals what the rays carry | 0.5 % at five suns |
| | The same without spreading, a control that has to fail | above 3 % from −4° on |
| | Spreading on the ray that came as near as 10 km | 0.90 at −1° and 0.69 at −6°, both by hand, within 0.05 |
| | Straight rays from the table against `walk.py`, the Sun at −4° | 0.5 % and three times the noise |
| | *Added:* bending of four rays against the program's own refraction, which is right to 0.05″, and against the ray's equation solved by small steps in the smooth air; their depth against the small steps | 0.5 % |
| 2 | The witness from outside: the light along the rays (`check.py foreign`) against sasktran2 in the same air, straight and bent without spreading: the zenith by light scattered once, three bands, the Sun at 0…−6° | 2 % |
| | For information: the zenith by straight over the zenith by bent rays at 460, 580 and 700 nm, the Sun at 0…−3° (`check.py printed`), against figure 5 of Wagner & Puķīte 2024 | none since the change below; it was: one and the same way, with spreading or without, within 0.02 at all ten points |
| 3 | The program's own air: the Sun at +5, 0, −3, −6, −9°, 31 directions, 16 bands (`check.py sky`) | none, it is the reference |
| 4 | The live shader (`program.mts`) over straight rays: the transport itself | luminance 10 %, u′v′ 0.005 down to −6°; luminance 20 % at −9° |
| 5 | The live shader over bent rays: what straight rays cost | the same |

Steps 1 and 2 decide whether the reference may be used. If either fails, steps 4 and 5 are not taken (until 25 December 2026: "nothing after it is
run", see below).

The line *added* came after the approval and before any run, on 24 December 2026. It can only stop the run, not let it pass.

## Step 2 was changed before the run

Found by hand on 24 December 2026, before any result: against the figure step 2 would probably fail at one point for a reason that is not ours.
Light scattered once, diluted by the rest, without spreading:

| | 0° | −1° | −2° |
|---|---|---|---|
| 580 nm, by hand / printed | 0.947 / 0.943 | | 0.846 / 0.845 |
| 700 nm, by hand / printed | 0.938…0.945 / 0.930 | 0.89…0.90 / 0.909 | **0.79…0.81 / 0.840** |

With the air in the geometric shadow left dark the last one becomes 0.85, so the printed program probably does not light that air, though bent
rays reach it. The paper does not say.

**Accepted by the user on 24 December 2026, before anything was run:** the figure is shown and decides nothing, whatever it says. The witness from
outside is sasktran2 in the very same air, with a gate of 2 %. It lights the geometric shadow, which its own tests check, and nothing has to be
read from a drawing. It does not know of spreading; that is held by the first line of step 1. In `.github/workflows/lab.yml` `sky` and `program`
no longer need `printed`.

## Made faster before the run

On 25 December 2026, before any result. No gate, no number of walks and no check is changed.

- `walks.py` serves all suns with one set of paths and passes through the shells once for a stretch instead of three times. A place on it is
  chosen with nearly the same chances as before, and what is found there is divided by the chance it had, so the result stays what it was. The
  first step compares it with `walk.py`, which is not touched.
- `sky` and the shader's `program` start together with steps 1 and 2 instead of after them. They say nothing of what they find; `answer` starts
  only if both steps pass.
- `sky` runs on ARM machines: the same band took 287 s there and 443 s on the usual ones. The way it was before it would have taken over 40 minutes.
- The tools were tried in air that is made up (CI 51677454951, 51678584737): another planet, haze three times as thick. Of the program's sky
  nothing was computed there; the shader was only run to see that it ends, its numbers were neither shown nor kept.
- There the bent and the straight light along the rays agree with sasktran2 within 0.23 %, and the new walks with `walk.py` within 0.1 % (noise
  0.12 %). Of nine places compared with the former walks one, near the horizon with the Sun at -2, was off by 2.8 of its noise. It and seven more
  near the horizon were computed again with other random numbers, twelve million walks each: none is off by more than 1.3 of its noise, which is
  0.04 to 0.08 %.

## Expected, by hand, light scattered once

- The printed figure leaves spreading out. At the Sun on the horizon and 580 nm: 0.95 without spreading, 1.01 with it, 0.943 printed.
- Step 5: at 550 nm in the zenith the program is about 10 % too dark at −2°, 15 % at −4 and −6°, more in the red and less in the blue, so its
  twilight is also too blue. With the Sun on the horizon there is almost no difference.

## Borders

One run in CI, not on a laptop. No repair of the shader follows from it by itself: that changes the picture and is decided
separately. If step 4 passes and step 5 passes, a line goes into `spec/validation.md` and the question is closed. If step 4 fails, the report says
where and by how much, and what bending costs is read only from straight over bent rays of the reference, not from the program.

Not looked at: refraction of the line of sight at the horizon, polarisation, clouds, other amounts of haze and ozone.

## The run of 25 December 2026 (CI 51683011273): it stopped at step 1

Step 2 is passed: light along the rays against sasktran2, the largest difference 0.27 %, the gate 2 %. In step 1 all is passed but one number of
the control:

| | found | gate |
|---|---|---|
| bending of four rays, against the program's refraction and against small steps | 0.04 % | 0.5 % |
| their depth, against small steps | 0.17 % | 0.5 % |
| light through a vertical line, five suns | 0.03 % | 0.5 % |
| spreading on the ray that came as near as 10 km | 0.895 and 0.682 | 0.90 and 0.69, within 0.05 |
| straight rays from the table against `walk.py`, the Sun at −4° | 0.991 ± 0.004 and 1.001 ± 0.001 | 0.5 % and three times the noise |
| **the vertical line without spreading, a control that has to fail** | **2.2 % at −4°**, 3.8 % at −6°, 6.2 % at −8° | above 3 % from −4° on |

The control is there to show that the check sees it when spreading is left out. It does, at four times the gate of the check itself, but less than
was reckoned by hand. By the plan the reference is then not used, and steps 4 and 5 are not taken. The skies and the shader's numbers are computed
and stored in the run; nobody has looked at them. No gate is moved. Whether they are opened with the control as it came out is for the user to
decide.

The trial in made-up air had shown 2.0 % in the same place, and that was put down to the other air. It should have been taken as a warning.

## Amendment, 25 December 2026: a stronger control

Allowed by the user after that stop, once, and written here before it is run. The skies and the shader's numbers are still unread. **The result above
stays as it is, a failed control. Its gate stays 3 %, that of step 2 stays 2 %.**

**What changes** is only what the control puts in. Where x is the light without spreading over the right light, place by place:

| | the light is spoiled by | through the vertical line |
|---|---|---|
| the first control | x, the spreading left out once | the mean of x: 1.022 at −4°, 1.038 at −6°, 1.062 at −8° |
| the control now | x³ | the mean of x³ |

**Why this is strong enough, without another estimate by hand:** both means have the same weights, the right light itself, so the mean of x³ is no less
than the cube of the mean of x. That is 1.067 at −4°, 1.118 at −6° and 1.198 at −8°, at least twice the gate, if the check sees what is put in. If it
shows less than 1.03, the check is blind, and the run stops for good.

- The mistake that matters in practice, the spreading left out once, is still shown on a line of its own: 2.2 % at −4° against the 0.5 % that the
  right light has to keep.
- All of step 1 is run again with the gates it had. Nothing in `sunlight.py`, `walks.py` and `air.mts` is touched: the stored skies and step 2 were made
  by the same code and stand.
- If step 1 passes, `answer` takes the skies and the shader's numbers that the run 51683011273 has stored, and steps 4 and 5 follow as planned.

## The answer, 25 December 2026 (CI 51684920403, details 51685516239)

**Step 1 is passed with the stronger control:** 8.7 % at −4°, 16.5 % at −6°, 31 % at −8°, the gate 3 %, and nowhere less than the cube of the first
control. All its other numbers are those of the first run. Then the stored skies and the shader's numbers were opened.

**Step 4, the transport itself: FAILS, by the colour at −6° alone.** The program over straight rays, the largest of 31 directions:

| the Sun | luminance | gate | u′v′ | gate |
|---|---|---|---|---|
| +5° | 1.5 % | 10 % | 0.0010 | 0.005 |
| 0° | 4.8 % | 10 % | 0.0012 | 0.005 |
| −3° | 5.2 % | 10 % | 0.0041 | 0.005 |
| **−6°** | 6.6 % | 10 % | **0.0115**, 20 directions of 31 beyond the gate | 0.005 |
| −9° | 11.8 % | 20 % | 0.018, noise up to 0.006 | none |

- The noise of the walks in colour is 0.0012 at most at −6°. Five directions are beyond the gate by more than three times that.
- **It is too blue, and more so the lower the Sun:** over all directions 392 nm is too bright by 5, 7 and 18 % at −3, −6 and −9°, 692 nm too dark by
  2, 6 and 13 %. At +5 and 0° no band is off by more than 2 %. What makes it so was not looked for.

**Step 5, against light that bends: FAILS** at 0, −3 and −6°, in luminance and in colour.

**What straight rays cost,** by the reference alone, straight over bent:

| the Sun | luminance in the zenith | the worst direction | u′v′ in the zenith | the worst direction |
|---|---|---|---|---|
| +5° | +0.5 % | +0.5 % | 0.0003 | 0.0009 |
| 0° | −0.7 % | −13 % at the horizon, under the Sun | 0.0002 | 0.0054 |
| −3° | −7 % | −16 % at 10° height, opposite the Sun | 0.0049 | 0.014 |
| −6° | −8 % | −18 % at 10° height, over the Sun | 0.0055 | 0.018 |
| −9° | −7 % | −15 % at the horizon, over the Sun | 0.0051 | 0.019 |

- In the zenith 692 nm loses 10 % at −3° and 16 % at −6°, 417 nm 2 and 3 %. So straight rays make the twilight too dark and too blue, the same way as
  the error of step 4, and the two add up.
- That is about half of what was reckoned by hand from light scattered once: the rest of the light has been scattered more often and feels it less.
- The printed figure (for information): without spreading our ratio is within 0.03 of it at all ten points, with spreading up to 0.12 above it. So
  the figure does leave spreading out, and its loss is too large.

**The question is answered and the study ends here.** Neither line goes into `spec/validation.md` as passed. Bent sunlight in the tables, and the colour
at −6° and below, are two repairs of the picture; whether they are made is for the user to decide.

## What makes it too blue: one run, 25 December 2026

Allowed by the user as part of the repair of the transport. Written before it is run.

`variant.sh` changes one thing of the program at a time: 8 orders of scattering instead of 4; harmonics to degree 12 with as many azimuths; 64 heights,
128 heights of the Sun or 64 angles of view in the table instead of 32, 64 and 32; 64 steps along the rays of the table instead of 24; 96 steps along
the line of sight instead of 32; numbers sixteen times as large in the table's half floats; heights and suns together; all of it. `variants.py` holds
each against the stored walks along straight rays by the measure of step 4, whose gate stays: u'v' 0.005 down to −6°.

- **It can change** the grid of the tables, the orders, the steps. What it costs is measured afterwards, for what helps.
- **It ends here:** one run. If nothing brings −6° within the gate, not even all of it, the colour at −6° is `DEFERRED`.

**The first part of the run (CI 51701130161):** no single change is enough. The colour at −6° goes from 0.0115 to 0.0095 at best, with 64 steps along the
rays of the table. Two of the eleven have no result: with all of it the page did not open within its 300 s, and with heights and suns together the
driver of the browser failed. All of it is run once more, as it was, with more time to open. No other combination is tried.

**The second part (CI 51779437528 and 51781809434)** gave nothing. Both times all of it was computed, in 16 to 18 minutes, and then the store of tables that
the checks keep (`checks/kept.ts`, not the program) failed on their size: a buffer of 268,963,840 bytes, half a megabyte over what the device had been
asked for, and with that raised, more text than a string of Node holds. The numbers of the sky were lost with it. The same variant is run a third time
without that store, beside the unchanged program by the same way, which takes two minutes and shows whether the way holds.

**The verdict (CI 51784155877, all three jobs passed): the colour at −6° is `DEFERRED`.** The way holds: the unchanged program by it gives what it gave
before. All of it at once does not pass either: u'v' 0.0079 against 0.005 (as it is: 0.0115; noise of the walks 0.0012). Down to −3° it stays within.

| the Sun | 392 nm, mean over directions | 542 nm | 692 nm | luminance, the worst direction |
|---|---|---|---|---|
| −6°, as it is | +7.1 % | −2.8 % | −6.5 % | −6.6 % |
| −6°, all of it | +0.3 % | −5.5 % | −4.6 % | −10.0 % |
| −9°, as it is | +17.9 % | −4.9 % | −12.8 % | −11.8 % |
| −9°, all of it | +2.2 % | −12.7 % | −8.7 % | −16.9 % |

- **Two errors, and they part here.** The excess of violet is of the grid: fine tables take it away. What is left is a lack of green and red, 5 % at −6°,
  that no fineness takes away, so it is in the method or in what both sides are given. Which of them was not looked for.
- In luminance the finer tables are the worse ones: the excess of violet had made up for a part of the lack.
- So a finer table is no repair, whatever it would cost, and none is proposed.
- **To return to it** takes a new reason: a measured twilight spectrum with a known column, or a need of the picture. The first question then is what takes
  the green and the red at one wavelength, 542.5 nm, order by order against the walks.
