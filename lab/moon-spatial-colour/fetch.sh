#!/bin/sh
# Downloads the WAC Hapke parameter maps (12.7 MB) into lab/moon-spatial-colour/data/params (git-ignored) and checks
# them against the MD5 their PDS4 label gives. The mosaics themselves are reduced in CI (reduce_wac.py); their
# 0.5° grids are committed under inputs/wac/.
set -e
cd "$(dirname "$0")"
mkdir -p data/params
B=https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/DATA/SDP/WAC_HAPKEPARAMMAP
curl -sSfL -m 300 -o data/params/WAC_HAPKEPARAMMAP_7BAND.IMG "$B/WAC_HAPKEPARAMMAP_7BAND.IMG"
curl -sSfL -m 60 -o data/params/WAC_HAPKEPARAMMAP_7BAND.xml "$B/WAC_HAPKEPARAMMAP_7BAND.xml"
echo "650101b79b84fffc812c26cd96a5cb66  data/params/WAC_HAPKEPARAMMAP_7BAND.IMG" | md5sum -c -
