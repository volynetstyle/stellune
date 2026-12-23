#!/bin/bash
# The checks of a job, a line of $CHECKS each, one after another: all of them, also after one that fails. Then the tables
# that none of them asked for are dropped from those kept for the next run (checks/kept.ts).
mkdir -p .tmp/kept
begun=$(mktemp)
failed=0
echo '| check | seconds | |' >> "$GITHUB_STEP_SUMMARY"
echo '|---|--:|---|' >> "$GITHUB_STEP_SUMMARY"
while IFS= read -r check; do
  [ -n "${check// /}" ] || continue
  echo "::group::$check"
  from=$SECONDS
  if bash -eo pipefail -c "$check" < /dev/null; then said=ok; else said=FAILED; fi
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
