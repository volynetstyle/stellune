#!/usr/bin/env bash
# The newest artifact of a name from any run of this repository, unpacked into a folder. None is no fault.
name=$1 to=$2
mkdir -p "$to"
id=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$name&per_page=20" --jq '[.artifacts[] | select(.expired | not)] | sort_by(.created_at) | last | .id // empty') || id=
[ -z "$id" ] && { echo "$name: nothing was kept"; exit 0; }
for attempt in 1 2 3; do
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" > "$RUNNER_TEMP/kept.zip" && unzip -qo "$RUNNER_TEMP/kept.zip" -d "$to" && { echo "$name: $(ls "$to"/*.json 2>/dev/null | wc -l) results were kept"; exit 0; }
  sleep 5
done
echo "$name could not be read; its pictures are measured anew"
