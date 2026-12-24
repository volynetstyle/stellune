# What the computing costs, and how it could cost less

A study of 24 December 2026, asked for by the user: nothing here changes the physics, a gate or a contract in force, and nothing was bought. Measurements of time and memory decide nothing about the table.

## What the work is made of

The table of spheroids is 54 432 particles (56 indices x 18 shapes x 54 sizes). They are independent of one another, so the work splits as finely as we like. What a particle costs grows with about the fourth power of its waves, and jumps where the arithmetic gets longer.

From the protocol of the table by the old order (CI 51465907793), every particle timed:

| | |
|---|---|
| all of it | 30.1 thread-hours |
| the dearest 1 % of the particles | 36 % of the time |
| the dearest 5 % | 85 % |
| particles in fours (64 digits) | 5 % of them, 84 % of the time |

By the rule of amendment 8, an estimate: 43 thread-hours, some 35 particles in sixes (96 digits), the dearest about 12 minutes on one thread.

One particle, one thread, on GitHub's machines (CI 51558112823, 51557834729):

| arithmetic | example | time | peak memory |
|---|---|---|---|
| pairs, 32 digits | x 40, 1.4 : 1, 83 waves | 1 to 2 s | 45 MB |
| fours, 64 digits | x 40, 2.6 : 1, 130 to 138 waves | 65 to 98 s | about 90 MB |
| fours | x 60, 2.2 : 1, 167 to 175 waves | 270 to 340 s | about 150 MB |
| sixes, 96 digits | x 40, 2.8 : 1, 144 to 147 waves | 570 to 610 s | about 100 MB |

**Memory is no limit:** the machine has 16 GB and four particles at once take less than 1 GB. **The number of cores is.** Within a particle the integrals over the surface cost about three times the elimination (an estimate from the counts of operations).

F between stations is small beside this: 15 stations fetched in 2 to 3 minutes each, then six parts of 3 to 4 minutes.

## Sharing the particles by cost

Now one job is one index. The indices are not equal, and inside a job the last long particle leaves other cores idle. From the timed protocol, for the new rule:

| machines of 4 threads | one index a job, now | particles shared by cost |
|---|---|---|
| 14 | 56 min | 46 min |
| 20 | 41 min | 32 min |

To do so: a list of particles with an estimated cost (waves to the fourth, times 14 for fours and 60 for sixes), dealt out from the dearest, each to the machine with the least. The estimate has to be only roughly right. **Gain: a fifth of the time, no change of a single number.**

## Keeping what does not change

- **Stations.** Since amendment 8 each is an artifact of its own (545 MB together, kept 30 days). They never change for past years, so they could be kept for good: as an asset of a release, which has no term, or as an archive with a DOI. AERONET's terms of use have to be read before that; until then the artifacts are enough.
- **Particles.** Each particle depends only on the solver's source, x, shape and index. Its name can be the SHA-256 of these. Then a change of the waves for some shapes computes only those shapes again; a change that touches 5 % of the particles need not cost all of it. A changed solver changes every name, so an old number cannot slip in.
- **Not the cache of GitHub:** 10 GB for the whole repository, of which 8.8 are in use by the app's own CI; what is put there pushes that out. Artifacts are the right place.

## Starting one part again

Done in amendment 8 for F, and works: a station is its own job, its answer is kept year by year, `gh run rerun --failed` repeats only what failed, and the parts of the computation start when all 15 are there. The table has it too, by index (at most 20 minutes are lost). Shared by cost, the piece that is lost would be as small as we choose.

## Other machines

Prices were read on 24 December 2026 and change; the times for the whole table (43 thread-hours) are estimates at the speed of GitHub's thread.

| where | what | the table | price |
|---|---|---|---|
| **GitHub, x86-64** (now) | 20 jobs at once x 4 threads, 6 h a job | 41 to 56 min | free for a public repository |
| **GitHub, arm64** | the same number, 4 cores of Neoverse | about the same or less | free |
| GitHub, macOS | 5 jobs at once x 3 cores | slower | free |
| Oracle, Always Free | 2 cores, 12 GB | about 21 h | free; a card is asked for, idle machines are taken back |
| Kaggle | 4 cores, 12 h a session (not confirmed) | about 11 h | free, by hand |
| Hetzner CCX63 | 48 threads | about 55 min | about EUR 1.4 an hour |
| AWS c8a.48xlarge, spot | 192 threads | about 15 min | about USD 2.1 to 2.4 an hour, may be taken away |

Measured side by side (particles a minute with all four threads busy; an experimental copy of the solver with NEON on arm64, the same source on x86-64):

| | pairs | fours | sixes |
|---|---|---|---|
| x86-64, EPYC 9V74 | 67 | 18.8 | 6.6 |
| arm64, Neoverse V3 | 77 | 18.9 | 8.1 |
| macOS, M1 | 56 | 15.7 | 4.5 |

arm64 is level or up to a quarter faster, for its four are whole cores and the x86 ones are threads two to a core. The summary lines that the solver prints are the same on all three; whole files were not compared. GitHub gives x86 machines of several kinds; for like particles they differed by up to 1.6 times.

Paid machines would save minutes, not days: **no reason to buy.** Asking GitHub's support for more jobs at once would do more, and costs nothing.

## Faster without another machine

None of these is done, and the gains of 3 to 5 are expectations, not measurements.

1. **Sharing by cost** (above): a fifth.
2. **Particles by name** (above): most of the work of the next change of the rule.
3. **Fewer normalisations** in fours and sixes: sums of products are kept unnormalised and tidied once at the end. Perhaps 1.5 to 2 times; the digits have to be checked again as in amendment 8.
4. **AVX-512** where the machine has it: up to twice as wide. Not every machine has it, so two builds are needed, and their results must be compared.
5. **Another arrangement of the integrals.** For spheroids the parts that cancel are known in closed form (Somerville, Auguié, Le Ru; [SMARTIES](https://ar5iv.labs.arxiv.org/html/1511.00798)), and doubles are enough where we need 64 or 96 digits. This could be the greatest gain, but it is another program: every check of amendment 7 from the beginning. Its code is free for research and teaching only, so the method would have to be written anew. Good as an independent comparison too.

## Recommended, when the user decides

1. Keep GitHub's free machines. Buy nothing.
2. Before the next whole table: sharing by cost and particles by name.
3. arm64 as a second platform: another kind of processor that gives the same numbers is a check in itself.

Sources: [limits of GitHub Actions](https://docs.github.com/en/actions/reference/limits), [GitHub's machines](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), [Hetzner's prices](https://costgoat.com/pricing/hetzner), [AWS c8a prices](https://go.runs-on.com/instances/ec2/c8a).
