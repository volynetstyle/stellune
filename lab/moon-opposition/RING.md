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
