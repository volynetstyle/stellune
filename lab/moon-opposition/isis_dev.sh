#!/bin/bash
# M3 pipeline development (PREREGISTRATION.md: only frames outside the witness set, centre phase above 20°).
# Two frames of volume CL_0030 with phase 20-40° (dev_frames.py) through the same ISIS calls as stage_g.py, with SPICE
# from the ISIS data area only; then stage_g.py's reader and blocks on the real geometry cube; then clemuvviscal's
# output, for the record of units and special pixels. Runs in CI (lab.yml, isis-dev) before stage G.
set -euo pipefail
cd "$(dirname "$0")"
HERE=$(pwd)
mkdir -p data/dev && cd data/dev
BASE=https://pds.nasa.gov/data/clem1-l_e_y-a_b_u_h_l_n-2-edr-v1.0
python -I "$HERE/dev_frames.py" "$BASE" cl_0030 > frames.txt
cat frames.txt
ls "$ISISDATA/base/dems" || true
while read -r url name; do
  curl -sSfL -m 300 -o "$name" "$url"
  base="${name%.*}"
  clem2isis from="$name" to="$base.cub"
  spiceinit from="$base.cub" shape=ellipsoid web=false
  phocube from="$base.cub" to="$base.geo.cub" phase=true emission=true incidence=true latitude=true longitude=true dn=false
  python -I - "$HERE" "$base.geo.cub" <<'EOF'
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0, sys.argv[1])
import stage_g as g
c = g.read_cube(Path(sys.argv[2]))
for k, v in c.items():
    print(f"  {k:6s} {np.nanmin(v):10.4f} {np.nanmax(v):10.4f} NaN {np.isnan(v).sum()}")
b = g.blocks(c)
print("  blocks", b["n"].shape, "n min", b["n"].min(), "phase", np.nanmin(b["phase"]), np.nanmax(b["phase"]),
      "lon", np.nanmin(b["lon"]), np.nanmax(b["lon"]))
EOF
  clemuvviscal from="$base.cub" to="$base.cal.cub"
  python -I - "$HERE" "$base.cub" "$base.cal.cub" <<'EOF'
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0, sys.argv[1])
import stage_c as c
dn, typ, base, mult = c.read_single(Path(sys.argv[2]))
print("  raw", typ, base, mult, dn.dtype, "DN", dn.min(), dn.max(), "at 0", (dn == 0).sum(), "at 255", (dn == 255).sum())
assert typ == "UnsignedByte" and (base, mult) == (0.0, 1.0)
iof, typ, base, mult = c.read_single(Path(sys.argv[3]))
iof = iof.astype(float)
valid = (dn != 0) & (dn != 255) & np.isfinite(iof) & (np.abs(iof) < 1e37)
mean, n = c.block_means(iof, valid)
print("  cal", typ, base, mult, "I/F", np.nanmin(iof[valid]), np.nanmax(iof[valid]), "blocks", mean.shape,
      "n min", n.min(), "median block I/F", np.nanmedian(mean))
EOF
  echo "== $base.cal.cub"
  catlab from="$base.cal.cub" | grep -iE "Units|Radiance|Reflect|IOF|I/F|Exposure|Dark|Flat" | head -20 || true
  stats from="$base.cal.cub" | grep -iE "Average|Minimum|Maximum|ValidPixels|NullPixels" | head -6
done < frames.txt
