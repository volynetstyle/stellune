# Which step makes July and August differ (rules fixed 2026-12-23, before any result)

**Question.** In the calendar of [SWEEP.md](SWEEP.md), series −1, the disc's light before the eye has the same
chromaticity on July 23 and August 21 (Δu′v′ 0.0007; Y 1.37 and 1.22 cd/m²), and the screen shows two colours
(Δu′v′ 0.064). Which step after the light makes the difference, and is it a property of vision or of the display?

**Known before the rules were written.** Read in `display.wgsl` and estimated from the calendar's saved numbers; not a
result. The display adds two things in the Moon's place: the lunar target at the Moon's own exposure
(`adaptation[31]`, 0.0108 per cd/m²), and the light of the air in front of it, in the scene target, at the sky's
exposure (`adaptation[0]`, about 7 in July and 20 in August). That air gives 0.3 % and 0.1 % of the disc's luminance,
but about 60 % and 67 % of what is shown there. The sum of the two agrees with the screen's luminance within 5 %. So
there are two candidates, not one:

- **G, the eye's chromatic adaptation:** the CAT02 gains of the place, which follow the sky.
- **E, two exposures in one place:** red light and blue air, mixed in a ratio the light does not have.

## Measurement

`ablation.mts`: `src/` and `public/` of `76bbb82` unchanged, the two instants of the calendar, the same view and
places. Four frames each: glare and chromatic adaptation on or off. Saved with each frame: both targets, all 48
numbers of the adaptation, the map of gains, the screen.

The display is then computed again from these (`shown` of `display.wgsl`, transcribed). With the glare the veil's one
scalar is solved from the screen's luminance.

**Gate.** The disc's centre computed again must match the screen within 1.5/255 per channel in all eight frames. If it
does not, there is no ablation until the transcription is right.

## Ablation

For the frame as the app shows it (glare on), the centre of the disc is computed four ways: as it is; without G (gains
1); without E (the air in front of the Moon at the Moon's own exposure); without both. D is Δu′v′ between July and
August, s the violet score of SWEEP.md, Y the shown luminance. The light's own u′v′ and Y are given beside them, with
the scotopic V. The 16 bands are contracted to XYZV before the eye, so the eye receives nothing more than these four.

- A step **makes the difference** if removing it alone takes away at least 75 % of D.
- If neither or both do, the two are said to act together, with all four numbers.
- If D without both is over 25 % of D, something else is at work too (tone, gamut or the stimulus), and it is named.
- The same for the violet itself: July's s without each step.

**Is it legitimate?** Adaptation is a law of vision; whether the model is inside its domain is then a question for the
eye's own witness. Two exposures of light that reaches one place of the retina along one ray are not a law of vision:
if E makes the violet, it is a property of the display's mapping. In either case the renderer is not changed here.

## First run: the gate failed (51303678907)

Seven of eight frames came out within 0.4–1.5/255. The one that matters, July as the app shows it, missed by
2.06/255 (blue). **So the first run decides nothing,** though the script printed its table and it was read:
without G 33 % of D is removed, without E 98 %.

The state seems not to have settled. The exposure differed between frames of one scene (6.75–6.80), and the slow part of the
adaptation has a half-life of 19.6 s, while the script waited 1.5 s and read the state after the screenshot.

**Second run, fixed before it starts.** The transcription, the gate, the instants and the judgement stay. Only the
measurement changes: the frame is taken once the exposures and the gains at the centre have moved by less than 0.1 %
in 2 s, and the state is read before and after the screenshot. If they differ by over 0.1 %, the frame is taken
again; after 90 s the job fails.

**Added as a diagnosis; it decides nothing.** `adaptation[31]` follows the Moon's mean luminance only down to 50 cd/m²
(`adapt.wgsl`), and this Moon has about 1.4. On the screen it is therefore *darker* than the sky beside it (0.0148
against 0.0243 before the tone curve), though its light is 380 times brighter. The table also gives the frame with the same law continued
below 50.

## Second run: no frames (51304439900)

Neither month settled within 90 s. The app moves the eye by at most 0.25 s per frame, and a software-rendered frame
takes longer than that, so the slow part (19.6 s) needs minutes.

**Third run, fixed before it starts.** Waiting for a settled eye asked the wrong thing: the gate needs the state *of the frame
shown*. The page's frames are held, and then the state, both targets, the gains and the screenshot are taken from the one
frame. The job fails if the state changes between the first and the last reading. The wait before it is the
calendar's, 1.5 s, and that frame decides. One more frame per month after 40 s is computed the same way and only reported: it shows
whether the eye's slow part matters. Transcription, gate and judgement stay as they were; the gate now covers ten frames.

## Result: two exposures make the difference (third run, 51305509712)

The gate is passed: the display computed again matches the screen within **0.10/255** in all ten frames. (A run between
them, 51305279718, stopped on a syntax error and drew nothing.) The misses of the first run came from reading the
state of another frame than the one shown.

| Centre of the disc | D, July against August | removed | violet s, July | s, August |
|---|---|---|---|---|
| the light before the eye | 0.0007 | | | |
| as the app shows it | 0.0582 | | 0.121 | 0.068 |
| without G, the adaptation's gains | 0.0392 | 33 % | 0.003 | −0.026 |
| **without E, the two exposures** | **0.0019** | **97 %** | −0.022 | −0.021 |
| without both | 0.0001 | 100 % | −0.023 | −0.023 |

In the frames taken after 40 s the figures are nearly the same: 30 % and 96 %.

- **By the rule, E alone makes July and August differ.** G alone does not reach 75 %.
- **The violet itself needs both.** E puts blue air over the red disc in a ratio that the light does not have (0.26 % of
  the luminance becomes 58 %), and G multiplies its short-wave part by six. Without either, July is not violet.
- **What it is.** Not a property of vision and not of the air: the light of one ray is split into two parts, each gets
  its own exposure, and only then are they added. Said generally: *radiance components exposed separately do not
  compose.* The violet Moon is the witness that found it.
- **Where it bites (diagnosis; decides nothing).** The Moon's exposure stops following its luminance at 50 cd/m²; this
  Moon has 1.4. With the law continued below 50, D falls by 84 %, and s to 0.007. The split remains, but the disc is
  again brighter than the air in front of it.

Nothing in the renderer is changed. A repair is a question of its own, with its own rules: the light of a pixel is added
first and exposed after. It must hold for the full Moon by day and by night too, for which the separate exposure was made.
