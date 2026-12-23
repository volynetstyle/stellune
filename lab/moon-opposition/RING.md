# The surge on the eclipse's ring, by limb sector: pre-registration (2026-12-22, before any number below is computed)

## Question

`EXTENDED.md` rejected the central direction for the light of the atmospheric ring (12 % at most, 3.3 % in the
median), but with a ring of uniform brightness. The real limb's light depends on azimuth and wavelength. This step
replaces the uniform ring by the 72 sectors of `lab/eclipse-limb/realsky.py` and measures what changes. It is a
reference, not a compression: no compact form is tried or judged here. One is pre-registered after the result, if
needed.

## Source (frozen)

- **Weights:** W_s(x, ψ, λ), the light reaching a lunar point through sector s: `realsky.py`'s direct (refracted) and
  scattered light, unchanged. The unbent sunlight passing more than 100 km above the ground is excluded: it is the
  Sun, not the ring.
- **Skies:** three real eclipses with committed inputs: 2008-08-16 umbra, 2011-06-15 E middle, 2019-01-21.
- **Lunar points:** x = 0, 800, 1600, 2400, 3200, 4000, 4600, 5000 and 6000 km from the shadow's axis, at 8 position
  angles ψ from 0° (one at x = 0). They cover the shadow, not only where the Moon passed.
- **Bands:** 442.5, 542.5, 617.5 and 692.5 nm.
- **Distance:** each eclipse's own Moon distance, less the Moon's radius.

## Measure (frozen)

Seen from the lunar point, sector s lies at θ_E (cos pa, sin pa) from the Earth's centre, the Sun's centre at
x/D along ψ, and the observer at o inside the Earth's disc: |o| = 0, 0.5 and 1 Earth radii, 8 azimuths. The ring's
height (under 60 km) is ignored; it moves k by at most 0.2 %.

  K_sector = Σ W_s k(α_s) / Σ W_s,   K_uniform = the same with equal W_s,   K_prod = k at the Sun's centre.

Reported as max, p50 and p95 per eclipse and band, separately for x ≤ 4600 km (umbra) and x > 4600 km (penumbra,
where the ring adds to direct sunlight; its share of the total light is given):
1. |ln(K_sector / K_prod)|: the error of the central direction. Against the 1 % gate.
2. |ln(K_sector / K_uniform)|: whether a uniform ring is enough. Against the 1 % gate.
3. The spread of ln K_sector over the four bands: whether K may stay grey. Against the 1 % gate.
4. Descriptive: the length of the weights' mean direction |c| (0 = even ring, 1 = one sector), and the number of
   sectors that give half the light.

## What follows

- 2 passes everywhere: azimuth does not matter, and K is a function of |o| and D only.
- 2 fails, 3 passes: a grey K that depends on the light's azimuth; its form is pre-registered next.
- 3 fails: the surge and the ring's spectrum cannot be separated; reported before any form is proposed.

## Checks

- The 2008 run repeats two of the 14 points in `out/realsky/2008_08_16_umbra_parts.json`, by sector, within 1e-4 of
  the point's light.

## Limits, known in advance

`realsky.py`'s own: single scattering, no clouds, no horizontal gradients along a ray. Three skies are not a
climatology. The deepest umbra is where the model has the weakest support from observation (2008).

## Result (2026-12-23, `ring.py`, CI run 51061099253, `out/ring.json`)

One of the six jobs was run twice: Zenodo answered 500 to its first download, before any computation. The check
against the saved 2008 points gave 2e-17. |ln| of the ratios, x ≤ 4600 km (the umbra), all bands:

| eclipse | uniform ring vs production, max / p50 | **sectors vs production, max / p50** | sectors vs uniform, max / p50 | band spread, max / p50 |
|---|---:|---:|---:|---:|
| 2008-08-16 | 10.7 % / 3.4 % | **10.2 % / 3.0 %** | 10.7 % / 3.0 % | 4.9 % / 0.2 % |
| 2011-06-15 | 11.1 % / 3.5 % | **10.6 % / 3.1 %** | 10.8 % / 3.1 % | 4.7 % / 0.2 % |
| 2019-01-21 | 11.5 % / 3.6 % | **11.1 % / 3.0 %** | 11.0 % / 3.2 % | 6.9 % / 0.3 % |

Measures 1, 2 and 3 all fail the 1 % gate.

- **The central direction stays rejected** at nearly the size the uniform ring gave.
- **The uniform ring is a wrong reference.** It is as far from the real one as production is.
- **K is not grey inside about 3200 km.** The band spread is 3-7 % at x ≤ 1600 km, at most 2.3 % at 2400 km and
  1.2 % at 3200 km, and under 1 % from 4000 km.
- **In the outer umbra the ring is one spot.** From x = 3200 km |c| is 0.95 or more in every band, and 2-6 sectors
  give half the light. Near the axis the light comes from up to 32 sectors.
- **In the penumbra** (x > 4600 km) the error of the central direction is at most 2.5 %, and the ring gives 30-47 % of
  the light at 5000 km and 7-9 % at 6000 km.

By the frozen rule the surge and the ring's spectrum cannot be separated: no grey factor K can pass. No form is
proposed here. The measures weigh all bands alike and take no account of how little light a band has near the axis.

# Compression of the ring's surge: pre-registration (2026-12-23, before any candidate's error was computed)

No grey K can pass, so K is taken per band, from what a compact limb field could carry besides brightness: the mean
direction of its light. For band b at a lunar point, c_b = Σ W_s e_s / Σ W_s, with e_s the unit vector to sector s in
the Earth's disc, in Earth radii. For any ring the mean square of the phase angle is θ_E² (1 + |o|² − 2 c·o): it
depends on the light only through c.

**Candidates,** in order; none has a fitted number. The first that passes is chosen and the rest are not needed.

- **R1, one angle:** K = k(θ_E √(1 + |o|² − 2 c·o)).
- **R2, spot and even ring:** K = |c| · k(θ_E |ĉ − o|) + (1 − |c|) · U(|o|). U is the surge averaged over an even ring.
  This keeps c exactly.
- **R3, von Mises ring:** the light spread around the ring as exp(κ cos φ) about ĉ, κ set by |c|. The smoothest ring
  with that c.

**Oracle:** the 72 sectors of the three eclipses, as above, with k averaged over each sector's 5° (16 points, even
light) instead of taken at its middle. The effect of that change is reported.

**Grid:** all lunar points and bands of the experiment above; observers at |o| = 0, 0.25, 0.5, 0.75 and 1 in 16
azimuths from 0°.

**Pass:** |ln(K / K_oracle)| ≤ 0.01 everywhere: every band, umbra and penumbra, all three eclipses.

**What a pass means:** the surge needs c_b and nothing more. It does not yet say how a limb field stores c_b(x, ψ), nor
how far one clear sky's c_b is from a real day's. That belongs to the limb field itself, and is pre-registered with it.

**If all fail:** the largest error of each is reported with where it is, weighted by nothing. No further form is tried
without the user's decision.

## Result of the compression (2026-12-23, `ring_forms.py`, `out/ring_forms.json`)

**No candidate passes.** |ln(K / K_oracle)| over all states:

| form | max | p95 | p50 | states over 1 % |
|---|---:|---:|---:|---:|
| production's central direction | 11.1 % | 7.2 % | 2.6 % | 77 % |
| R1, one angle | 4.5 % | 1.4 % | 0.05 % | 7.8 % |
| R2, spot and even ring | 3.1 % | 0.5 % | 0.04 % | 1.9 % |
| **R3, von Mises ring** | **1.79 %** | 0.25 % | under 0.01 % | 0.2 % |

- Averaging inside each sector moves the oracle by at most 0.09 %.
- R3 fails only at x ≤ 2400 km (1.45-1.79 % at most in every band). From 3200 km it is within 0.7 %, from 4000 km
  within 0.13 %.
- Its worst state is 2019-01-21, x = 2400 km, 442.5 nm, |c| = 0.88, with the observer on the Earth's edge at the bright
  spot. There the surge is steepest and the shape of the spot matters, not only its mean direction.

So the mean direction carries almost all of the ring's surge, but not to 1 % everywhere. By the rule, no further form is
tried here.

# The second harmonic: pre-registration (2026-12-23, before its error was computed)

Approved by the user after the result above: the failure is where the surge is steepest and the shape of the spot
matters. One physical coordinate is added, and one form is tried, once.

- **Input:** the first two circular moments of a band's light, m₁ = Σ W_s e^{iφ_s} / Σ W_s and m₂ = Σ W_s e^{2iφ_s} / Σ W_s
  (the light even within each 5° sector). Four numbers per band, all from the 72 physical weights.
- **Form R4:** the ring's light is the maximum-entropy distribution with these moments,
  w(φ) ∝ exp(a₁ cos φ + b₁ sin φ + a₂ cos 2φ + b₂ sin 2φ), and K = ∫ w k dφ / ∫ w dφ. R3 is the same with m₁ alone. The
  four coefficients are solved from the moments. Nothing is fitted to K.
- **Oracle, grid, bands, eclipses:** exactly those of the compression above.
- **Solver:** the moments must be met to 1e-7 in every state, or the run is void and says so; it is tested on synthetic
  distributions first. No state is left out.
- **Pass:** max |ln(K_R4 / K_oracle)| ≤ 0.01 over everything. 1.0 % and a bit is a fail.
- **Reported, deciding nothing:** p95, p50, the share and the number of states over 1 %, and where the largest is. They
  tell a real closure from one spike moved down.

**If it passes:** the ring's surge is two circular moments per band. Whether `eclipse.limb` is built now or deferred is a
separate decision.
**If it fails:** stop. No third harmonic, no mixture. R3's 1.79 % is then weighed as a bounded exception.

## Result of the second harmonic (2026-12-23, `ring_moments.py`, `out/ring_moments.json`, one run)

**It passes.** max |ln(K_R4 / K_oracle)| = **0.59 %** over all 50,700 states; none is over 1 %.

| form | max | p95 | states over 1 % |
|---|---:|---:|---:|
| R3, first moment | 1.79 % | 0.25 % | 0.2 % |
| **R4, first and second moments** | **0.59 %** | **0.045 %** | **0** |

- Every band is at most 0.58-0.59 %. The largest error is in the same state as R3's, now three times smaller.
- By distance from the axis: at most 0.6 % to 2400 km, 0.2 % at 3200 km, 0.1 % beyond.
- The moments were met to 7e-9 in every state.

So 72 sectors reduce to two circular moments per band, four numbers. This is a compression error against our own model of
three skies, not the accuracy of an eclipse. K itself is still an integral over the reconstructed ring; a production form
would tabulate it. The user deferred `eclipse.limb` until the lunar JPEG is replaced (2026-12-23).
