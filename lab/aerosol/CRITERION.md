# Whose optics? An independent criterion for the table of spheroids

**APPROVED by the user on 24 December 2026. Nothing of it had been computed then.** One correction to III was accepted by the user on the same day, also before anything was computed; it stands [below](#a-gap-in-iii-found-on-made-up-numbers), and the text approved first is left as it was. With it **the criterion is frozen.** It is computed only if K2 passes. Asked for with amendment 10 of [PREREGISTRATION.md](PREREGISTRATION.md): should 7.1 turn out to test agreement with somebody else's inversion and not what is physically true, that is to be shown apart, and an independent criterion laid down before any new experiment.

## What 7.1 tests

It takes AERONET's sizes, index and share of spheres, makes a phase function with our table, and compares it with AERONET's. That one is no measurement: it was computed with AERONET's table, from sizes and an index that were found with the same table. So 7.1 asks **whether our table is AERONET's.**

| what shows it | |
|---|---|
| sizes, index, share and phase function are put out by one inversion | [K3.md](K3.md), stage 1 |
| for spheres, where the exact answer is known, AERONET's depth is 1.8 % off at 675 nm, mostly by the coarse step between its sizes | [K3_CHAIN.md](K3_CHAIN.md) |
| two tables made apart agree within 0.2 % below x = 40, and both miss 7.1, by the same amounts for the same x | [TOOLS.md](TOOLS.md), K3_CHAIN.md |
| the authors of AERONET's table give it an error of 1 to 3 %, a good part of our 5 | [Dubovik et al. 2006](https://doi.org/10.1029/2005JD006619) |

**What does not follow:** that AERONET's table is wrong, for the cause is not known; nor that ours is right, for that is shown for single particles (K1) and not yet for the table (K2). **7.1, its 5 % and its outcome stay: not passed.**

**And it is not without weight.** In 7.2 the truth has AERONET's phase functions in it (amendment 2), while the forms are made with a table. If the two differ by 5 to 8 %, a form is blamed for a quarrel between two tables. There has to be one set of optics on both sides. **Whose, is the decision that this criterion is for.**

## The criterion

**I. Is the table right? Asked of Maxwell's equations.** K1 and K2, with all their old gates.

**II. Whose sky is nearer to the measured one? Asked of the instruments.** The full description is computed in two ways. **A:** with AERONET's published phase functions and albedos, as now. **T:** with the table's own, from the same sizes, index and share. All else is the same for both: the training sites and their days, almucantar and principal plane, 440 and 675 nm, the rings, the rule for anomalous scans, the transport.

- For every cell (air, ring, band, scan) with 30 days or more: the median of ln(computed / measured), as in 7.3.
- One number for each description: the root mean square of these medians over all cells, S.
- D = S of T less S of A. Days are drawn anew by site, the same ones for both, 4000 times. The 90 % interval of D decides: below zero, the sky sides with the table; above zero, with AERONET; across zero, it does not tell them apart.

**III. Can this test see?** Two descriptions that are known to be worse go through it too: spheres in the place of all spheroids; and T with its distance from A doubled, ln P11 = 2 ln T - ln A. The interval of D has to lie above zero for both. If not, the test is blind. It then decides nothing, and the question goes back to the user.

| I | II | then |
|---|---|---|
| passed | the table, or not to be told apart | **the table is used on both sides,** in the full description and in the forms. AERONET's phase functions become a witness |
| passed | AERONET | the full description keeps AERONET's phase functions. The coarse kind of the forms is made of their mean over the training sites (section 11, amendment 2) |
| not passed | not asked | the same |

- "Not to be told apart" goes to the table, because the difference then does not matter for a sky, and AERONET's optics are to be had for its own days only.
- Beside the table there always stands: 7.1 not passed.
- Afterwards 7.3 says, as ever, which cells may judge a form, with the description that was chosen.
- Nothing is adjusted to win. There is no second try with other cells, sites or measures.

## What is known beforehand

**On training sites this is no blind test.** From the published medians, put together on paper, dust in the almucantar would stand like this (ln of computed over measured, %):

| | 3–6° | 6–10° | 10–30° | 30–80° | 80–120° | >120° | root mean square |
|---|---|---|---|---|---|---|---|
| 440 nm, A | -3.4 | -6.1 | +2.6 | +0.7 | -4.6 | -3.8 | 3.9 |
| 440 nm, T, a guess | -7 | -10 | +1 | -1 | -1 | +2 | 4.9 |
| 675 nm, A | 0.0 | -2.8 | +2.1 | +3.0 | -2.7 | -3.6 | 2.6 |
| 675 nm, T, a guess | -1 | -5 | +2 | +1 | +1 | +3 | 2.5 |

So the table comes nearer beyond 80° and moves away within 10° of the Sun. **It can lose.** Of the principal plane nothing is known for T.

- AERONET fitted its sizes to these very almucantars, with its own table. So the almucantar favours A. The principal plane took no part in that fit.
- **The first draft of this page had another rule:** every cell that A passes, T has to pass too. It was dropped before anything was computed, when the guess above showed that two cells within 10° of the Sun would decide it against T, the very ones to which the sizes were fitted. The rule above treats both alike. A criterion that is chosen in knowledge of a likely outcome has to say so.
- The proof without foreknowledge comes with the closed sites, by 7.3, for the form that is chosen.

## What it costs

One run in CI: the ceiling as before, with four phase functions in the place of one. The ceiling has to be repeated after amendment 9 in any case. It cannot begin before K2 is done, for the table that it judges is not made yet.

## To the letter

Written after the approval and before anything was computed. The tool is `tools/whose.py`.

- **A day counts in a cell** if its depth times its air mass is 0.2 or more and its aerosol can be seen, as in 7.3, with A and with T. So the same days serve all four descriptions.
- **The principal plane** has the depth of its own time, as in the accepted map of cells (`tools/cells.py`). Planes that are anomalous by amendment 5 are left out, each band by itself.
- **A** is carried from AERONET's bands to the instrument's own wavelengths by the table, and takes the degree of polarisation from it, as amendment 2 has it.
- **Doubled:** ln P11 = 2 ln T - ln A, made to a mean of 1; the albedo is twice T's less A's, from 0 to 1; the degree of polarisation is T's.
- **Days are drawn** by site, for all cells and descriptions at once. The interval runs from the 5th to the 95th percentile. The seed is 20261224.
- **Tried beforehand,** with nothing of T's looked at: on twelve days of four training sites, A gives the errors of the published ceiling (almucantar) and of the accepted map (plane) within 0.0003, and the same scans go to the rule of amendment 5.

## A gap in III, found on made-up numbers

**Found before anything was computed. The correction below was accepted by the user on 24 December 2026, with K2 still running and none of the criterion's numbers in existence.** Section III above is kept as it was approved, so that both can be read.

III calls the doubled distance "known to be worse". That holds if the sky is A's, or lies between A and T. **It does not hold if the sky is T's:** then A and the doubled one stand equally far from it, one on either side. The interval of the doubled one lies across zero, and the test is called blind just when it sees best. On made-up errors with T much nearer than A, D of T was -1.2 % (-1.2 to -1.0), and the word was still BLIND.

- **The correction:** if the interval of D for T lies below zero as a whole, the doubled one is not asked. A test that has told T from A is not blind to that distance. Spheres are asked in every case.
- **What it changes:** one outcome only. T nearer than A, and the doubled one not worse than A, now reads "the sky sides with the table" and no longer "blind, back to the user". No other outcome changes. This one is in the table's favour, so it had to be decided before the numbers are seen.
- **The user's conditions:** the outcome "the sky sides with the table" needs what was approved for it, the whole 90 % interval of D below zero, and no threshold moves. Spheres are asked in every case. In every other outcome the doubled one is asked as before.
- **Should the two texts ever differ,** the tool says so beside its answer.

**Tried on skies whose side is known** (`tools/whose_try.py`, [evidence/criterion-tried.txt](evidence/criterion-tried.txt)). Real are the 587 days, the cells, the planes left out, the scatter from day to day, and the distances of a day's optics from AERONET's, here with MOPSMAP's table. The median of every cell is taken out, so nothing is left in it of what the real sky says. Made up is only where the sky stands.

| the sky is | D of T, 90 % interval, % | the answer |
|---|---|---|
| the table's | -1.41 to -0.91 | the table |
| AERONET's | +1.06 to +1.39 | AERONET |
| halfway between them | -0.22 to +0.25 | not told apart, both controls seen: the table is taken |
| beyond the table, at the doubled one | -1.76 to -1.50 | the table |
| the table's or AERONET's, the two half as far apart | -0.59 to -0.25; +0.32 to +0.56 | told apart, each to its own side |
| the table's or AERONET's, the two alike to 1/50 | -0.01 to +0.01, both | blind to the doubled one, back to the user |
| the table's or AERONET's, 30 times the scatter | -0.45 to +0.33; -0.28 to +0.48 | the same |
| that of spheres | | blind to spheres, back to the user |

- **It is symmetrical.** With the sign of the scatter turned, a sky of AERONET's gives the mirror image of a sky of the table's, S and interval, to 2e-18.
- **It sees well enough:** half the distance is still told apart, and only 30 times the real scatter makes it blind.
- **The interval lies nearer to zero than D itself,** for medians of drawn days carry the scatter once more. That makes the test more careful, and in the same way for both sides.

**Frozen from here on:** this page, and the commands of `tools/whose.py`, until the answer is there.
