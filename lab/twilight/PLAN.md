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

Steps 1 and 2 decide whether the reference may be used. If either fails, nothing after it is run.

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

## Expected, by hand, light scattered once

- The printed figure leaves spreading out. At the Sun on the horizon and 580 nm: 0.95 without spreading, 1.01 with it, 0.943 printed.
- Step 5: at 550 nm in the zenith the program is about 10 % too dark at −2°, 15 % at −4 and −6°, more in the red and less in the blue, so its
  twilight is also too blue. With the Sun on the horizon there is almost no difference.

## Borders

One run of about half an hour in CI, not on a laptop. No repair of the shader follows from it by itself: that changes the picture and is decided
separately. If step 4 passes and step 5 passes, a line goes into `spec/validation.md` and the question is closed. If step 4 fails, the report says
where and by how much, and what bending costs is read only from straight over bent rays of the reference, not from the program.

Not looked at: refraction of the line of sight at the horizon, polarisation, clouds, other amounts of haze and ozone.
