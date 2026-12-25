#!/bin/bash
# variant.sh <name>: changes one thing of the program's own transport, in this copy of the tree. PLAN.md, "What makes it too blue".
set -euo pipefail
cd "$(dirname "$0")/../.."
A=src/render/shaders/atmosphere.wgsl L=src/render/shaders/lut.wgsl T=src/render/atmosphere.ts P=lab/twilight/program.mts
put() { # <file> <from> <to>: it has to stand there exactly once
  [ "$(grep -cF -- "$2" "$1")" = 1 ] || { echo "$1: '$2' is not there once"; exit 1; }
  FROM=$2 TO=$3 perl -pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/' "$1"
}
suns() { put $A 'const DENSITY_MUS = 64u;' "const DENSITY_MUS = $1u;"; put $T 'muS: 64,' "muS: $1,"; }
heights() { put $A 'const DENSITY_R = 32u;' "const DENSITY_R = $1u;"; put $T 'r: 32 }' "r: $1 }"; }
views() { put $A 'const DENSITY_THETA = 32u;' "const DENSITY_THETA = $1u;"; put $T 'theta: 32,' "theta: $1,"; }
orders() { put $T 'const ORDERS = 4;' "const ORDERS = $1;"; }
degree() { put $T 'const SH_L = 8;' "const SH_L = $1;"; put $L 'const SH_L = 8u;' "const SH_L = $1u;"; put $L 'const FIELD_PHI = 8u;' "const FIELD_PHI = $1u;"; }
steps() { put $L 'const FIELD_STEPS = 24u;' "const FIELD_STEPS = $1u;"; }
ray() { put $P '32u, layer' "$1u, layer"; }
scale() { put $A 'const DENSITY_SCALE = 32768.0;' "const DENSITY_SCALE = $1.0;"; }
# Nothing of the checks' store of tables (checks/kept.ts): it carries them out of the page as text, and the largest do not fit into a string of Node.
put checks/browser.mts 'return software ? withKept(browser, fresh) : browser;' 'return browser;'
case "$1" in
  as-it-is|plumbing) ;;
  orders-8) orders 8 ;;
  degree-12) degree 12 ;;
  heights-64) heights 64 ;;
  suns-128) suns 128 ;;
  views-64) views 64 ;;
  field-steps-64) steps 64 ;;
  sky-steps-96) ray 96 ;;
  numbers-x16) scale 524288 ;;
  heights-64-suns-128) heights 64; suns 128 ;;
  # Its tables take the software GPU longer than a page may usually take to open.
  all-of-it) put checks/browser.mts 'timeout: 300_000,' 'timeout: 3_000_000,'; orders 8; degree 12; heights 64; suns 128; views 64; steps 64; ray 96 ;;
  *) echo "no such variant"; exit 1 ;;
esac
git --no-pager diff --stat
