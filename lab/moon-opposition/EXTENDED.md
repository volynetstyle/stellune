# The opposition surge for extended sources: pre-registration (2026-12-22, before any number below is computed)

## Question

Production (76bbb82) applies the surge k(α) once per light path, at one phase angle:
- **direct sunlight:** α = the angle Sun–Moon–observer, at the Sun's centre;
- **earthshine:** k = 1 (`lunarReflectance(ROLO_MIN)`), although its phase (Earth–Moon–observer) is 0–2°;
- **light from the atmospheric ring during an eclipse:** α of the Sun's centre, as for direct light, although the
  light arrives from the Earth's limb.

The question is how large the error of each is, against the surge averaged over the incoming directions:

  K_ext = ∫ k(α(ω)) W(ω) dω / ∫ W(ω) dω,

with k as merged (B = 4.118, h = 0.0598) and nothing else new.

## The three sources (frozen)

Geometry is seen from a point on the Moon. The observer is on the Earth's surface, so seen from the Moon it is offset
from the Earth's centre by up to the Earth's angular radius θ_E = asin(R_E/d), about 0.95° (d from 356,000 to
407,000 km). The surface's own normal does not enter α; only the source direction and the observer's do.

1. **The Sun's disc.**
   - Angular radius 0.2666° (at 1 AU, scaled with distance).
   - W is the limb-darkened radiance; Stellune's own solar limb law (`solarLimbMean`'s law) is used.
   - Central approximation: k(α_centre). Grid: α_centre 0–3° in 0.05° steps.
2. **The Earth's disc (earthshine).**
   - Angular radius θ_E. W is the Earth's lit part, as a Lambert sphere lit by the Sun, uniform albedo.
   - Two errors are reported: against production's k = 1, and against a central k(α_centre of the lit part's
     centroid).
   - Grid: the observer's offset from the Earth's centre 0–θ_E (seen from the Moon), in 9 positions along and
     across the Sun direction; the Moon's phase (Sun–Earth–Moon) 0–180° in 10° steps; d at 356,000, 384,400 and
     407,000 km.
3. **The atmospheric ring (eclipse).**
   - The light arrives from the Earth's limb: a ring of angular radius θ_E (refraction moves the apparent ring by
     less than 0.02°, ignored).
   - W along the ring is uniform in azimuth (clear sky). As a second variant, W follows the per-sector light of the
     limb model (`lab/eclipse-limb`, the 2008 umbra sector split) where available.
   - Production's approximation: k at the Sun's centre α.
   - Grid: the lunar point's position in the shadow (from the axis to the penumbra's edge), the observer's offset
     as in 2, d as in 2.

## Decision (frozen)

The measure is |ln(K_ext / K_production)|, per source, over its grid.
- **At most 0.01 (1 %) everywhere:** the cheap approximation stays for that source.
- **More than 0.01 anywhere:** that source needs a correction. Its form is pre-registered separately, as one
  compact function of the geometry Stellune already has. Nothing is fitted here.

Reported, deciding nothing: the p50 and p95 over each grid, and where the maximum is.

## Not in this step

- The Moon's surface relief (the surge is a disc-level law here, as merged).
- Any change to B or h.
- The ring's spectrum (k is grey, so only W's angular shape matters).
