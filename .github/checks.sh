#!/bin/bash
# The checks of a job, a line of $CHECKS each, one after another: all of them, also after one that fails. Then the tables
# that none of them asked for are dropped from those kept for the next run (checks/kept.ts).
#
# On ARM the process of the software GPU crashes now and then (a segmentation fault in SwiftShader) when it first runs a
# large program: in one of four openings that make the tables of a place, never on x86 and never on a real GPU
# (2026-12-30). Such a check begins again, with the tables that it has kept by then, and says so. Any other failure is one.
# A check speaks through `tee` below: its failure has to come through as well.
set -o pipefail
mkdir -p .tmp/kept
begun=$(mktemp)
said_by=$(mktemp)
LOST='A valid external Instance reference no longer exists|software GPU was lost'
failed=0
echo '| check | seconds | |' >> "$GITHUB_STEP_SUMMARY"
echo '|---|--:|---|' >> "$GITHUB_STEP_SUMMARY"
while IFS= read -r check; do
  [ -n "${check// /}" ] || continue
  echo "::group::$check"
  from=$SECONDS
  for again in 1 2 3 4 5 6 7 8 no; do
    if bash -eo pipefail -c "$check" < /dev/null 2>&1 | tee "$said_by"; then said=ok; else said=FAILED; fi
    [ $said = FAILED ] && [ $again != no ] && grep -qE "$LOST" "$said_by" || break
    echo "::warning title=The software GPU was lost::$check, begun again ($again)"
  done
  echo '::endgroup::'
  echo "$check: $said, $((SECONDS - from)) s"
  echo "| \`$check\` | $((SECONDS - from)) | $said |" >> "$GITHUB_STEP_SUMMARY"
  if [ $said = FAILED ]; then
    echo "::error title=Check failed::$check"
    failed=1
  fi
done <<< "$CHECKS"
find .tmp/kept -mindepth 1 -maxdepth 1 ! -newer "$begun" -exec rm -rf {} +
exit $failed
