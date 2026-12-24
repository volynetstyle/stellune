# K3, stages 3 to 8: link by link from our dust to AERONET's

**Protocol, 24 December 2026, on the user's word.** Written before any of it was computed. Stages 1 and 2 are in [K3.md](K3.md), the plan in [K2_K3.md](K2_K3.md). K2 is not begun.

**What is to be explained.** With one set of sizes, index and share of spheres, our table and MOPSMAP's give dust 5 to 8 % more light beyond 120° than AERONET publishes. AERONET retrieves with tabulated kernels (Dubovik 2006). GRASP carries kernels of the same origin, on the user's computer only.

**What the kernels can and cannot show.** AERONET's sizes, index and phase functions came out of such kernels. If the kernels give the phase functions back, that shows by which arithmetic the numbers were made, and **says nothing about nature.** Nature is asked of the measured sky, and not here.

## Known when this was written

- 7.1 with both open tables and, on the computer only, with the kernels, read by a rule of our own (a spline in ln x of the plain values).
- For 120 retrievals of spheres Mie gives more extinction than AERONET: +0.4, +1.7, +1.2 and +0.3 % at 440, 675, 870 and 1020 nm.
- The source of GRASP, read for its rules today:
  - kernels at 41 sizes a step of ln r apart, for one wavelength, 0.34 um; each is a triangle in ln r;
  - for another wavelength they are read at the same x **by a cubic spline in x itself, not in its logarithm**: extinction and absorption as they are, P11 through its logarithm;
  - between indices a line in n and a line in ln k;
  - at the end P11 is divided by its own mean over the sphere, taken **on the angles that are asked for,** with ln P straight between them. AERONET publishes 83 angles, the first ones 0, 1.7 and 3.9°.
- From 0.34 um the bands 440, 675, 870 and 1020 nm lie 0.95, 2.53, 3.46 and 4.04 steps away: two near a node and two near the middle between nodes, and those two are the ones where the extinction of spheres is off.
- **Not known:** the effect of any of these rules, of the shapes in the kernels' files, any kernel against our solver.

## The links

| | link, as the user has set them | what is replaced | published? |
|---|---|---|---|
| 1 | spheres | Mie, by the rules above; then the kernels made for spheres | the rules yes, the kernels no |
| 2, 3 | single particles; their mean over all turns | **cannot be parted with the kernels:** their files hold only the sum over the shapes. Between our solver, MOPSMAP, Mishchenko's program and ADDA both are checked already ([TOOLS.md](TOOLS.md)). Here they are one link, the last | no |
| 4 | shapes and their weights | the ratios and weights that stand in the kernels' files, in the place of ours, each computed by our solver | no |
| 5 | sum over sizes | direct, against triangles at 41 sizes and the spline in x | yes |
| 6 | norm | by our own scattering, against the mean on the 83 angles | yes |
| 7 | index | a line in n and in ln k between the kernels' nodes, against the index itself; tried on spheres | yes |

## How

- **Spheres:** the 120 retrievals of stage 2, part B, at four bands. From Mie at the index itself: + link 5, + link 6, + link 7, then the kernels.
- **Dust:** the 40 days of 7.1 at Banizoumbou, Dakar and Solar_Village, 675 nm, with 440 nm as the control; spheroids alone. For links 4 to 6 all days get one index a band, the node of the kernels next to the days' median, so that no rule of the index takes part. Our solver to x = 40, the tail of `hybrid.py` above, the same in all variants.
- **Order.** Links 4, 5 and 6 are switched on in all six orders, and the smallest and largest effect of each is given. The last link, the values of the kernels, can only come last, for they exist only for their own shapes and triangles. By size: each kernel against ours with the same shapes, triangle and index.
- **At the end** the kernels by their own rules, with each day's own index and spheres, against what AERONET publishes, at all 15 stations.
- Measured as in 7.1: the mean of ln of the ratio in a ring, the median of the days; and extinction.

## What is said of the outcome, fixed now

- **A link matters** if in every order it moves the median of a ring beyond 80° at 675 nm by 0.5 % or more at one station at least. That is a tenth of the gate of 7.1.
- **A link carries the difference** if in every order it takes away half or more of what lies between our dust and the kernels' beyond 120° at 675 nm, at all three stations.
- **The rule of the spline explains spheres** if with links 5 and 6 the largest median of extinction over the four bands falls from 1.7 % to 0.5 % or less. A **prediction,** which may fail: it takes away 1 to 2 % at 675 and 870 nm and less than 0.5 % at 440 and 1020.
- **The arithmetic is AERONET's** if at the end every median of a ring is within 0.5 %, at all stations and both bands. Otherwise there is a difference that we do not know.
- **What does not carry it is said as clearly.** A rest is given as a rest.

## What does not follow

- No shapes, weights, sizes or index are changed to come below 5 %. No rule is taken over because it brings us nearer to AERONET: a coarser sum is not better for being theirs. Whether a chain that is meant to give back AERONET's numbers should use AERONET's arithmetic is a decision for the user, after this.
- 7.1 stays not passed. K2, F, the forms and the closed sites are not touched.
- Of the kernels nothing is published, neither numbers nor outcomes made with them, until the user decides.

## Amendment 1, 24 December 2026: another rule for the step of size, to be tried on retrievals not yet looked at

**Known then:** the ladder of the spheres on the 120 retrievals of stage 2. **The prediction failed:** with the spline in x the largest median of extinction stays at 1.6 %. So the spline does not explain spheres. After that, and only then, six wavelengths for the kernels and five rules were tried on the same 120, thirty pairs in all. One of them stands out: kernels at 0.34 um and from size to size **a straight line in ln x and in ln of the value.** It leaves 0.0, 0.2, 0.2 and 0.1 % of extinction in the four bands, and brings the rings nearer as well.

**That is a supposition and no result:** the best of thirty, found on the data that it is judged by. Not known: anything of the retrievals below, and anything of dust.

- **The rule, fixed:** extinction, absorption and scattering x P11 from size to size by that line; ln P11 from whole degrees to AERONET's 83 angles by a straight line; then link 6. Only Mie and AERONET's published numbers take part (`tools/chain.py line`).
- **The data:** the next eight retrievals of each of the 15 stations in the order of the same hash, 120 that nobody has opened.
- **Nearer to AERONET's arithmetic than ours** it is if the largest median of extinction over the bands is 0.5 % or less, and at 675 and at 870 nm the 95th percentile of the ring from 80 to 120° is half of that of the direct sum, or less.
- **AERONET's own** we call it only if, besides, every median of a ring is within 0.5 %.
- For dust it is then link 5b, beside link 5 and judged by the same measures.
- Whatever comes out, **it is no better way of summing.** A straight line between 41 sizes is coarser than the sum itself. If AERONET does it so, the difference is an error of the tables, which AERONET's sizes and index have taken up, and not one of ours.

# Result, 24 December 2026

Printed in full: [evidence/chain.txt](evidence/chain.txt). **Links 2, 3 and 4 and the kernels at the end need numbers from the kernels' files. They have been computed on the user's computer, and their outcome is not published here.** What follows rests on Mie, our own solver and AERONET's published numbers alone.

| | outcome |
|---|---|
| **The spline explains spheres** | **NO, the prediction failed.** The largest median of extinction stays at 1.63 % (1.65 without it) |
| **5, sizes** by triangles and spline, dust | **does not matter:** 0.03 % at most in any ring, station, band and order |
| **6, norm** on the 83 angles | **does not matter:** 0.06 to 0.18 % (up to 0.9 % after the line of 5b, whose own error it makes good) |
| **7, index** by lines, spheres | 0.04 % of extinction and of any ring |
| **5b, a straight line in ln of both** (amendment 1), 120 new retrievals | **nearer to AERONET's arithmetic than our sum: YES. AERONET's own: NO** |

## The straight line between sizes

On retrievals that took no part in finding it, median and [95 % of the absolute values]:

| | extinction, direct sum | by the line | 80 to 120°, direct sum | by the line |
|---|---|---|---|---|
| 440 nm | +0.43 [0.79] | **+0.03** [0.36] | -0.56 [1.07] | **-0.10** [0.39] |
| 675 nm | +1.81 [3.04] | **+0.30** [1.22] | -1.31 [2.77] | **-0.51** [0.96] |
| 870 nm | +1.52 [2.67] | **+0.39** [1.14] | -0.80 [2.22] | **-0.22** [0.82] |
| 1020 nm | +0.25 [0.75] | **+0.06** [0.59] | -0.10 [0.62] | **-0.04** [0.30] |

So the rest that stage 2 found in spheres at 675 and 870 nm behaves as the coarse step of a table would: these bands lie between two of its sizes, 440 and 1020 nm nearly on one. **What stays:** 0.73 % beyond 120° at 675 nm, where 0.5 was asked for, and three more rings at 0.51 to 0.57 %. The rule is therefore not called AERONET's; something in it is still different.

**It is no better way of summing.** The direct sum is the more exact one. If AERONET reads its table so, its sizes and index have taken up the error.

**For dust** the same line moves the rings beyond 80° at 675 nm by -0.3 to +1.0 %, depending on the order with the norm; together with the norm by +0.3 to +0.9 %, away from AERONET. In no reading does it take the 5 to 8 % of dust away.

## What this says about dust

The sum over sizes, the norm and the index are not where the 5 to 8 % beyond 120° come from, all three together being worth a few tenths of a percent, and the line has the wrong sign. The ends of the sizes were not either ([K3.md](K3.md)). What is left are the light of the single particles, their shapes, and AERONET's own table, which may be another than the one we know.

7.1 stays not passed; nothing was changed in the table or in the chain.

## Amendment 2, 24 December 2026: the last cycle, and its end

By amendment 10 of [PREREGISTRATION.md](PREREGISTRATION.md) K3 ends today: two hours of active work, from 13:45 UTC. Written before any of the following was computed.

**The question that is left, and the decision it can change.** No link explains what dust leaves against AERONET. Is any of it **a fault of ours**, in the reading of AERONET's sizes, index and share of spheres? Every table goes through that reading, and F and the forms after it. So a fault there would have to be mended, as the ends were. **A cause on the other side changes nothing that we build,** and is not looked for.

**The tests, a closed list.** With our table, and on the user's computer with the kernels as well:

| | asked | how |
|---|---|---|
| a | are spheres and spheroids mixed as AERONET mixes them? | 600 days, 15 stations. The rest beyond 120° = s f1 + d f2 + h f1 f2, with f1 and f2 the shares of the ring's light from spheres and from spheroids. A right mixture leaves h f1 f2 below 0.5 % where it is greatest, h / 4, or an interval of h that holds nothing (90 %, stations drawn anew) |
| b | is it the published share itself? | dust, with the share set to nothing and with it doubled |
| c | which sizes would have to scatter otherwise? | dust, a factor for each of the groups x 0–6, 6–14, 14–22, 22–40 and above, by least squares over the days |
| d | which angles? | dust, the rest at each of the 83 angles |
| e | which index? | dust, rank correlation of the rest with n and with k |

**A fault of ours** is called only what is one change of reading, has a source in AERONET's documents, and brings the median beyond 120° within 0.5 % at all three stations of dust and both bands. What does so without a source is a supposition and is `DEFERRED`.

**Beside it, from documents alone (K3b):** by which methods AERONET's kernels were computed, at which size one gives way to the other, and what their authors say of the error. The kernels are not computed again.

**`DEFERRED` in any case,** because no answer would change what is built: AERONET's own arithmetic between its sizes beyond amendment 1; its published asymmetry above 1; its exponents and its residual of the Sun.

*Two remarks on the kernels, of which nothing is published, were taken out of this amendment after its commit. The question, the tests and the rule are as committed.*

# Result of the last cycle, 24 December 2026

In full: [evidence/rest.txt](evidence/rest.txt) (`tools/rest.py`), with our table and, beside it, with MOPSMAP's. A quarter of an hour of the two hours was used. What was run with the kernels stays on the user's computer.

**No fault of ours was found. `truth.py` stays as amendment 9 left it.** No reading on the list brings dust within 0.5 %.

| | outcome |
|---|---|
| a, mixture | **by the rule as written NO** with our table: at half and half 1.8 % less than the two kinds by themselves would give (-3.2 to -0.1). YES with MOPSMAP's, just so (-2.5 to +0.0). **Looked at after the result:** it is the size of the particles and not the mixing. With the five numbers of test c, found on dust alone and put on every day, 0.01 and 0.07 % are left, and the intervals hold zero |
| b, the share | with no spheres at all 8.4, 6.2 and 5.7 % become 7.7, 5.7 and 5.3 (440 nm); with twice as many it gets worse. Not the reason |
| c, sizes | **here the rest sits,** see below |
| d, angles | it begins near 75° and grows to 5 to 8 % between 120 and 170°, and to 10 to 14 % straight back |
| e, index | the more is absorbed, the smaller it is: rank correlation with k from -0.58 to -0.71 in all six cases. With n there is no steady sign |

**By how much the light beyond 120° would have to change for dust to agree with AERONET,** %:

| x | share of that light, 440 and 675 nm | ours, 440 | ours, 675 | MOPSMAP, 440 | MOPSMAP, 675 |
|---|---|---|---|---|---|
| below 6 | 43, 33 | +0.5 | -0.8 | +0.1 | -0.9 |
| 6 to 14 | 23, 29 | -8.3 | -5.4 | -8.9 | -5.2 |
| 14 to 22 | 12, 22 | **-12.5** | **-12.4** | -10.5 | -12.9 |
| 22 to 40 | 15, 11 | **-18.5** | **-18.2** | -17.6 | -17.0 |
| above 40 | 3, 1 | -20 (-29 to -13) | -22 (-45 to 0) | +6 (-3 to +13) | +4 (-20 to +27) |

- **It goes by x.** The two bands agree within their intervals, though the same x is another radius in each. A mistake in the distribution of sizes would go by radius.
- **Up to x = 40 both tables ask for the same,** though they come from different programs. Above 40 they part: there both are approximate, and that is K2's matter.
- Five numbers found on 120 days of dust hold on the other 480 days as well: whatever the share of spheres, the median rest is then between -0.1 and -1.1 %. In dust 95 % of the days are within 1.1 %, where it was 10 to 11 %.
- They describe the difference. They are no correction, and nothing is multiplied by them.

## What the documents say

[Dubovik et al. 2006](https://doi.org/10.1029/2005JD006619), of which stage 1 had only the abstract, has now been read in full. Paragraphs in brackets:

- Mishchenko's T-matrix code was used up to the point where it still converged, "below x ~ 30-60 (depending on refractive index and aspect ratio)" [63]. "From that point onward we continued simulations using the approximate geometric-optics-integral-equation method" of Yang and Liou [17].
- Each step of size is summed over 100 points in the first method and 20 in the second [19].
- **Stated error of the phase function:** 1 to 3 % up to 175° [21], "expected average accuracy below 3%" [63], less good beyond 175°. One of three identities for light sent straight back held only within 10 to 15 % for dust at 440 nm [22].
- Between the nodes of the index the kernels are interpolated in straight lines on a logarithmic scale [16]. That answers point 16 of stage 1; link 7 has it at 0.04 %.

**This does not explain the difference.** By the authors' account the table is good to 1 to 3 % where both open tables ask for 5 to 18. More is not to be had from documents, and the kernels are not made again.

**ADDA** at x = 17, 3 : 1, stands in the middle of that range. It knows nothing of our equations and has 0.5 to 0.7 % less light than our solver beyond 30°, no more than its own change from 12 to 18 dipoles a wavelength (0.8 %). The rest asks for 12 to 18 % there. **So the rest is not a fault of our solver at this size.** One particle, 1.33 + 0.01i, while dust has an index of about 1.5 ([K1.md](K1.md)).

## K3 ends here

**What is left, as a rest: dust beyond 120° has 5.7 to 8.4 % more light by our table than AERONET publishes. We know where it sits, and not why:** in spheroids of x above 6, the more so the larger they are and the less they absorb.

`DEFERRED`, each with what would bring us back:

| | come back if |
|---|---|
| why AERONET has less light sent back from x = 6 on | the measured sky sides with AERONET there ([CRITERION.md](CRITERION.md)) |
| AERONET's arithmetic between its sizes, beyond amendment 1 | its numbers ever have to be given back to the digit |
| the published asymmetry above 1, the exponents, the residual of the Sun (A8, A10, A11) | anything of ours comes to read these columns |
| the exact wavelength of a band; steps between the shapes | a gate is missed by less than 1 % |

7.1 stays not passed, with its 5 %.
