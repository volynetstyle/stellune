# Building the asset and its law (rules fixed 2026-12-23, before either was made)

M2 was chosen on 0.5° grids ([README.md](README.md)); the user accepted it. Here it becomes a file and a formula.

## The map

1. The six bands of WAC_EMP on 2048 × 1024 (`build_map.py`, CI run 51308240604), weighted by ȳ × the solar spectrum as M2 was.
2. **The polar tiles have another level.** Found in the build: at 60° they drop by 8–18 %, by a different factor in each band, in
   both hemispheres alike. MDRHAP has no step there, so it is the bridge: each band and pole is multiplied by
   (median EMP/MDRHAP at 50–60°) / (median EMP/MDRHAP at 60–70°) over the near side. That is M2's own rule for 60–70°.
3. **Cells without data** (4.4 % of the grid's cells, nearly all beyond 80°, where the Sun hardly rises) take the mean of
   the measured surface around them, over the smallest neighbourhood that has any. They are marked in a mask kept beside the source.
4. **Coding:** 8 bits, one channel, logarithmic: Y = Y₀ · r^(code/255), so the error is the same share everywhere. Lossless.

**Gates.** Coding error under 0.5 % at every cell that is not clipped, and at most 0.01 % of cells clipped. The step across 60° under
2 %. The decoded file with M2's law must again pass EPIC's gate (0.05 and 0.10 mag) and be within 0.005 mag of the RMS that M2
had on the 0.5° grids. That repeats the test on the same witness; it is no new evidence.

## The law

M2 is Hapke's formula summed over six bands. At run time it must be one formula, the same for the pixels and for the disc's
integral, and cheap in both.

- One set of parameters in place of six.
- For the phase of the moment, a table of F = P/Lommel–Seeliger over photometric latitude and longitude, the
  lit part of the disc exactly filling the table; read by linear interpolation.
- Earthshine meets the same surface at g = 0: the same formula with the light from the observer.

**Gate:** against M2, both normalised to the disc, within 1 % RMS and 2 % at worst over 1′ patches at least 90 % lit, at
g = 0, 1.55, 5, 10, 30, 60, 90, 120 and 150°. The smallest table that passes with half of that to spare is taken.

## Amendment 1 (after the first assembly)

The first assembly **failed the gate on the step at 60°**: +3.8 % in the north, +1.5 % in the south, against 2 %. The
gate was badly put. It compared the brightness of two neighbouring rings, and the surface itself brightens there: MDRHAP, which has no
seam, rises by about 5 % over the same rings in the north. The limit stays at 2 %; what it is applied to is now the step in the *ratio to
MDRHAP* (58–60° against 60.5–62°), which only a seam can make. The other gates passed as they stood.
