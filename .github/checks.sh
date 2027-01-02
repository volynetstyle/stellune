#!/bin/bash
# The checks of a job, a line of $CHECKS each, one after another: all of them, also after one that fails. Then the tables
# that none of them asked for are dropped from those kept for the next run (checks/kept.ts).
#
# On ARM the process of the software GPU crashes now and then (a segmentation fault in SwiftShader) when it first runs a
# large program: in one of four openings that make the tables of a place, never on x86 and never on a real GPU
# (2026-12-30). Such a check begins again, with the tables that it has kept by then, and says so.
#
# Any other check that fails is run once more by itself. What is wrong is wrong the second time as well, and fails. What was
# only a moment of a busy machine passes, and the job with it; but it is not silent: a warning and the summary name the check
# and what it said the first time, for a check that often needs its second run has a fault to be found. With AGAIN=0 the
# first failure counts: for what can only repeat itself.
# A check speaks through `tee` below: its failure has to come through as well.
set -o pipefail
mkdir -p .tmp/kept
begun=$(mktemp)
said_by=$(mktemp)
LOST='The software GPU was lost'
failed=0
echo '| check | seconds | |' >> "$GITHUB_STEP_SUMMARY"
echo '|---|--:|---|' >> "$GITHUB_STEP_SUMMARY"
while IFS= read -r check; do
  [ -n "${check// /}" ] || continue
  echo "::group::$check"
  from=$SECONDS
  lost=0
  left=${AGAIN:-1}
  note=
  while true; do
    if bash -eo pipefail -c "$check" < /dev/null 2>&1 | tee "$said_by"; then said=ok; else said=FAILED; fi
    [ $said = FAILED ] || break
    if [ $lost -lt 8 ] && grep -qE "$LOST" "$said_by"; then
      lost=$((lost + 1))
      echo "::warning title=The software GPU was lost::$check, begun again ($lost)"
    elif [ "$left" -gt 0 ]; then
      left=$((left - 1))
      note=$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$said_by" | grep -m 1 -E 'Error|FAIL' | tr -d '|`' | cut -c 1-160 || true)
      note=${note:-it ended without a word}
      echo "First run failed, the second begins: $note"
    else
      break
    fi
  done
  echo '::endgroup::'
  echo "$check: $said, $((SECONDS - from)) s"
  echo "| \`$check\` | $((SECONDS - from)) | $said${note:+, first: $note} |" >> "$GITHUB_STEP_SUMMARY"
  if [ $said = ok ] && [ -n "$note" ]; then echo "::warning title=Passed only the second time::$check. First: $note"; fi
  if [ $said = FAILED ]; then
    echo "::error title=Check failed::$check"
    failed=1
  fi
done <<< "$CHECKS"
find .tmp/kept -mindepth 1 -maxdepth 1 ! -newer "$begun" -exec rm -rf {} +
exit $failed
