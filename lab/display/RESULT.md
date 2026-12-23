# The frozen law in the renderer: gate 1 failed (2026-12-23)

**The law of LAW.md does not pass its gates. It is not merged, and the eclipse stays closed.** No gate was moved and no number of the law was changed.

Law `026c992` (`display/one-exposure`) against `master`, SwiftShader. Runs 51366018398 and 51368702629; the control is run 51400592997. Read with `gates.mts` and `replay.py`.

## Gates

| gate | limit | result | |
|---|---|---|---|
| 0, light moved between targets | 0.5 code | 0.0005 at most, naked eye and magnified | passed |
| 1 `day` | 5 codes, contrast 5 % | -0.4, +1 % | passed |
| 1 `moonzoom` | | -0.5, +1.5 % | passed |
| 1 `fullmoon` | | **-5.88**, -2.4 % | **failed** |
| 1 `crescent` | | **-8.24**, -2.3 % | **failed** |
| 1 `evening` | clipped: not more | **-13.97, -32 %, clipped 0 -> 3.6 %** | **failed** |
| 1d, bit for bit up to 2M | 0 pixels | 0 in `noon`, `ground`, `range`; 28 to 754 by one code in the four night scenes | see below |
| 2, two violet months | D <= 25 % of 0.0582, s <= 0 | 24.2 %, s -0.018 and -0.016, disc lighter than the air | passed, D barely |
| 3, a dimmed Moon | | falls all the way, always lighter than the sky at twice its light | passed |

In the first run gate 0 failed in the magnified views. That was a fault of the harness, mended in `026c992`; the numbers above are of the second run.

**1d.** The law's build against itself differs in the same way: 239 pixels in `moonless`, 833 in `zenith`, 35 in `sirius`, 39 in `venus60`, one code each. The light of the points itself comes out up to 0.1 %
different from page to page. So the test as written cannot be passed at night by any law, this one included, and it says nothing against this one. By the letter it has failed.

## The law or the code?

The law. The canvas is within 1.04 codes of the law in Float64 in all eight frames held to it, with a mean of -0.004 to -0.007. `law.py`, frozen before any frame, gives the same loss on the same light:

| brightest part | master | law.py | renderer |
|---|--:|--:|--:|
| fullmoon | 208.3 | 203.1 | 202.5 |
| crescent | 176.5 | 170.0 | 168.6 |
| evening | 180.0 | 172.4 | 170.6 |
| moonzoom | 206.8 | 206.3 | 206.3 |

LAW.md foresaw the full Moon at -2 to +0.4, `crescent` at -2.3 to -4.0 and `evening` at **+1.6 to +5.1**. The synthetic discs were not like the real ones. Real light is uneven (maria, terminator), and F, weighted by
the light itself, follows its brightest part: F is 1.04, 1.07 and 1.19 of the disc's mean. That it explains the whole loss is likely and was not isolated.

## Report 1 and 2: what changes above 2M

Codes; the mean is of the signed luma over all pixels above 2M.

| scene | mean | most | | scene | mean | most |
|---|--:|--:|---|---|--:|--:|
| fullmoon | +2.5 | 64 | | venus 0.05° | +137 | 251 |
| glow, 30° | +5.3 | 64 | | venus crescent | +178 | 255 |
| glow, 10° | +13.7 | 40 | | jupiter 0.05° | +121 | 255 |
| moonzoom | +11.3 | 78 | | saturn 0.05° | +128 | 255 |
| twilight | -4.3 | 125 | | jupiter 0.3° | -41.5 | 126 |
| sunset | -2.2 | 57 | | venus to the naked eye | -0.02 | 24 |
| low Sun | -2.0 | 51 | | sirius | -0.17 | 145 |
| noon | -1.1 | 19 | | moonless | -0.09 | 79 |
| range | -1.1 | 8 | | zenith | -0.06 | 52 |

Report 3, the GPU's cost, was not measured: a law that fails is not merged.

## Faults beyond the gates

- **Planets in an eyepiece get a white halo with a stepped black ring.** The M of a magnified field is a mean of logarithms, so the black sky sets it: at Jupiter, 0.05°, from 668 to 0.00085 cd/m2. The eye's own stray light is then far past 2M.
- **A dark ring round the Moon.** From 21,900 M to 1,500 M the sky's light falls fourteenfold while A stays at about 60,000 M, and the sky is shown at a level 70. Further out A drops within a third of a degree and the sky goes up to 107,
  down to 96 and up again (`glow`, 0.55 to 2 degrees). F is a normalised mean, so it does not fall with distance until its Gaussian is cut at 3 sigma.
- **The violet Moon becomes a bright red one** in a red glow, 55 -> 144 and 58 -> 148 codes. No longer violet, but the gate asked only that.
- The grey glow, the named hold-out, stays: a degree from the Moon's edge it is about 10 codes darker, from six degrees out up to 13 lighter.

## Decision (user, 2026-12-23): DEFERRED pending perceptual research

`eclipse.limb` was deferred because no compact form of known physics was accurate enough. Here it is not known which law a form should approximate. `F`, `V`, q = 4.4, the 3 to 5 % of filled area, 8000 cd/m2, no local history and the
shape of the response each have a reason, but together they are fitted to the picture there is, not derived from an independent model of vision. So there is no second law by the same road.

| part | status |
|---|---|
| Light is added linearly before any exposure | confirmed by the experiment (gate 0) |
| One path through the eye for all light | accepted as the architecture |
| Local adaptation as in LAW.md | rejected |
| Violet Moon | cause known (two exposures), repair deferred. Under this law it was not repaired either: it became bright red |
| `eclipse.limb` | DEFERRED |
| The eclipse as a hold-out | stays closed |
| GPU cost of the new display | not measured |

**Before a next law**, from published measurements and not from our frames:

1. how adaptation spreads over the retina, and how sharp its edge may be;
2. the perceived contrast of extended bright objects on a dark ground;
3. scatter in the eye and disability glare;
4. mesopic vision;
5. showing an HDR scene on an SDR display with its local contrast kept.

The fifth is not physiology. What the eye perceives and how a monitor shows it need not be one transform; trying to make them one may be where part of the conflicts come from. That is a hypothesis, not a result.

**What of the rings is known.** Their place follows from the law as written: F, a normalised mean, holds A up until its Gaussian is cut at 3 sigma, and there A drops. So they are its own edges, not the picture's.

**Kept whole**, to reproduce the rings: the renderer at the tag `archive/display-law-1` (`026c992`), `gates.mts`, `replay.py`, and in `failed/` the numbers of all scenes with the frames of `glow`, `jupiterbig`, `evening` and
`violet7` (`was` is master, `is` the law; lossless). `evening` has only 55 pixels of lit disc: its 32 % of contrast is a coarse number, its failure is not.
