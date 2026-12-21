#!/bin/bash
# M3 pipeline development (PREREGISTRATION.md: only frames outside the witness set, centre phase above 20°).
# Runs in CI after ISIS is installed: picks one filter-A and one filter-B frame of volume CL_0030 with phase 20–40°,
# and runs clem2isis → spiceinit → phocube → clemuvviscal on them, printing labels and statistics.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data/dev && cd data/dev
BASE=https://pds.nasa.gov/data/clem1-l_e_y-a_b_u_h_l_n-2-edr-v1.0
python -I ../../dev_frames.py "$BASE" cl_0030 > frames.txt
cat frames.txt
while read -r url name; do
  curl -sSfL -m 300 -o "$name" "$url"
  base="${name%.*}"
  clem2isis from="$name" to="$base.cub"
  spiceinit from="$base.cub" shape=ellipsoid || spiceinit from="$base.cub" shape=ellipsoid web=true
  phocube from="$base.cub" to="$base.geo.cub" latitude=true longitude=true phase=true incidence=true emission=true
  clemuvviscal from="$base.cub" to="$base.cal.cub"
  for c in "$base.cub" "$base.cal.cub"; do
    echo "== $c"; catlab from="$c" | grep -iE "Lines|Samples|Bands|Type|FilterName|Units|Center|Gain|Offset" | head -20
    stats from="$c" | grep -iE "Average|Minimum|Maximum|ValidPixels|NullPixels|LisPixels|LrsPixels|HisPixels|HrsPixels" | head -12
  done
  echo "== $base.geo.cub"; catlab from="$base.geo.cub" | grep -iE "Name|Bands" | head -12
  for b in 1 2 3 4 5; do stats from="$base.geo.cub+$b" | grep -iE "Average|Minimum|Maximum" | head -3; done
  catlab from="$base.cal.cub" | sed -n '/History/,$p' | head -5 || true
  cathist from="$base.cal.cub" 2>/dev/null | tail -30 || true
done < frames.txt
