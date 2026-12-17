# Scene cost record, 2026-12-17

**The scene pass takes 28 % of its former GPU time on a wide night and 43 % by day. The image is the
same to about one step of its storage.** Control A is `8d7ad36`. The candidate is `16637f9`. Times are
GPU timestamps on the [M0 machine](m0.md#replay-identity) (Iris Xe) at 2340 × 5064 device pixels, the
median of 18 frames in one page load per variant. Controls repeated within 0.1 ms. CI is Chrome on
SwiftShader and gives the errors below, not times.

## Outcome

| Scene pass, ms | A | Transfer table | Two pipelines | Refraction map, finer table | Rectangles |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wide night, 100° | 41.3 | 21.2 | 19.5 | 20.8 | **11.3** |
| Wide night with Barnard 68 | 41.3 | | | | **11.7** |
| Day, 70° | 18.9 | 13.9 | 8.5 | 8.1 | **8.1** |

- **Transfer table.** The transmitted XYZV of zodiacal light, 48 black bodies and the emission field is
  tabulated once per place over elevation. A pixel no longer sums 16 bands of a Planck spectrum.
- **Two pipelines.** Discs, the emission field and the dark cloud keep all 16 bands. Other pixels use a
  shader without that code.
- **Refraction map.** It replaces the arcsine, the table of angles and a rotation.
- **Rectangles.** The 16-band pipeline draws only the pixels a source can reach. In the wide night that
  is the Hα field, 1.2 % of the view. Barnard 68 takes 31 × 32 pixels.

## What remains

Each row removes one part from the candidate. Parts overlap on the GPU, so the rows do not add up.

| Removed, ms saved | Wide night (11.6) | Day (8.1) |
| --- | ---: | ---: |
| Milky Way | 2.8 | not drawn |
| Sky map | 2.3 | 1.7 |
| Zodiacal light | 2.1 | 1.3 |
| Refraction | 0.7 | 0.2 |
| Landscape texture | 0.5 | 1.1 |
| Rectangles | 0.3 | none in view |
| All light from beyond the air | 5.8 | 1.4 |
| Everything: a constant colour in both targets | 6.6, leaving 5.1 | 3.7, leaving 4.5 |

In the night view the points take another 1.7 ms and the display about 7.2 ms, so a frame that redraws
the scene costs about 20.5 ms at this size. By day the display takes 9.7 ms, more than the scene.

**The refraction map and the finer table.** Together they added 1.1–1.4 ms to a wide night while the
16-band shader still covered it. The map alone added 1.2 ms and the finer table nothing (−0.1 ms). That
shader holds both the map and the angles the discs need. In the fast shader the map saves 0.5 ms against
the angles, and 4096 columns cost 0.1 ms more than 1024. Both stay.

## Equality

- In 11 scenes, 99.99 % of the values are within 0.12 % of A. One half-float step is 0.098 %. Single
  pixels around Barnard 68 reach 0.25 %. Views of the Sun and of the day sky are identical.
- `check:detail` compares the table with the spectral sums for three places (allowed 0.2 %, worst
  0.16 %, below the horizon of a mountain). It also moves the Sun, the Moon, the field and the cloud
  over the edge of the view. In 249 positions the frame equals one that draws all sources everywhere.
- `check:invalidation` and `check:detail` show that switching between the pipelines makes no resources.
  The lunar target is made once, with the first view that needs it.
- `check:alloc` passes on the M0 machine: 2.3, 24.1, 27.3 and 9.8 KB per frame paused, running, by day
  and panning. It does not work on SwiftShader, where A fails it too: a run has 3–8 frames.

## Open limits

- One GPU was timed. Views of the Moon, the Sun and nebulae were timed only on SwiftShader.
- `rgba16float` for the sky map was rejected for now: its scotopic channel overflows near the Sun.
- `shader-f16` was not tried.
- Daylight still computes the zodiacal light (1.3 ms). Whether it is always below a storage step there
  has not been shown.
