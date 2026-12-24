# A question for later

Written down on 24 December 2026 at the user's wish. **Not begun:** no data chosen, no rule fixed, nothing computed for it.

> The spectrum of extinction being known, which least further observation narrows the uncertainty of the angular distribution of the scattered light the most?

**Why it is asked.** [F_CROSS.md](F_CROSS.md): days that the direct Sun cannot tell apart have skies that differ by 7 % in the middle and 32 % in the worst of twenty at 3 to 6° from it. Something else has to be observed, and the question is what is the least.

**What "least" and "most" would have to mean,** before anything is computed:

- the cost of an observation: one number or many, one instrument or two, whether it can be had without calibration;
- the gain: by how much F falls in every ring, not on the average over the sky;
- the error of the new observation is counted in, or a perfect one would always win;
- an observation is not judged by itself: one direction of the sky says much about its neighbours.

**What could be tried** (no order, none favoured): one more wavelength of the direct Sun, beyond 870 nm; the brightness of one direction of the sky; the ratio of two directions, which needs no calibration; polarisation of one direction; the kind of the air mass or the humidity.

**A hint, not a result.** Beyond 30° the two skies of a pair differ almost by one factor only, so one brightness might be enough there. Near the Sun the shape differs, and that factor hardly helps. This was seen in the same 55 pairs from which the question comes, so it must not be used to answer it.

**Before it can begin:** the verdict on our own table of spheroids, F computed again with it, and the user's word. A pre-registration of its own.

# A second question for later: how far the exact part of the table can reach

Written down on 24 December 2026 at the user's wish. **Not begun.** It waits for a faster solver to be accepted by itself: that is another program, and every check of amendment 7 has to be repeated with it.

> The table is exact up to x = 40 for every particle. Can the limit follow the particle instead, x_max = f(n, k, ratio, error allowed), so that the approximate tail stays only where an exact solution is too dear or does not converge?

**Seen so far,** two particles computed once with the experimental solver on a laptop, n = 1.60, nothing absorbed. This is no proof of convergence: neither was repeated with more waves.

| x | ratio | seconds, one thread | reciprocity | energy | forward (gate 1e-5) |
|---|---|---|---|---|---|
| 59.77 | 2:1 | 25 | 2.4e-8 | 7e-15 | 6.1e-6 |
| 88 | 1.4:1 | 19 | 6.3e-11 | 4e-15 | 1.1e-5, over the gate |

**The forward check has to be mended first.** The solver takes 1e-4 rad for the angle 0, and by x = 88 the light has already fallen by 1e-5 there. With 1e-5 rad the same particle gives 6.7e-8. So the check sees the angle, not an error of the solution. The gate stays where it is; the angle has to come closer to 0.

**What else would have to be settled before anything is computed:**

- the rule for the waves was fitted up to x = 60 and has to be checked beyond, with more waves for each kind of particle;
- the tail is now made from the mixture of all shapes at one common limit; with a limit for each shape it has to be made shape by shape;
- what it is worth. First written here: little, because sizes above 40 give 1 to 3 % of dust's light beyond 3°. That holds for the median day only. On the worst of 600 days they give 31 % at 3° from the Sun (440 nm), above 60 still 10 to 17 %, above 90 about 5 %; and the tail failed its gates ([TOOLS.md](TOOLS.md)). So a limit of 60 would not be enough by itself.
