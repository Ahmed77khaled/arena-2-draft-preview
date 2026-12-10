#!/usr/bin/env bash
set -euo pipefail
repo=Ahmed77khaled/arena-2-draft-preview
test "$GITHUB_REPOSITORY" = "$repo"
[[ "$SOURCE_SHA" =~ ^[a-f0-9]{40}$ ]]
scratch=$(mktemp -d)
tag="evidence-s22-limitations-${SOURCE_SHA:0:12}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
names=(s22-review-evidence s22-local-review-build s22-existing-deck-regression)
files=()
gh api "repos/$repo/actions/runs/$GITHUB_RUN_ID/artifacts" > "$scratch/actions.json"
for name in "${names[@]}"; do
  entry=$(jq -ce --arg name "$name" '.artifacts | map(select(.name == $name and .expired == false)) | max_by(.created_at)' "$scratch/actions.json")
  id=$(jq -r .id <<< "$entry")
  zip="$scratch/$name.zip"
  gh api "repos/$repo/actions/artifacts/$id/zip" > "$zip"
  test "$(stat -c%s "$zip")" = "$(jq -r .size_in_bytes <<< "$entry")"
  test "sha256:$(sha256sum "$zip" | cut -d' ' -f1)" = "$(jq -r .digest <<< "$entry")"
  unzip -tq "$zip"
  test "$(unzip -p "$zip" candidate-sha.txt)" = "$SOURCE_SHA"
  files+=("$zip")
done
cat > "$scratch/notes.md" <<EOF
Exact source: $SOURCE_SHA.

- S22 evidence ZIP: natural and reduced-motion Chromium screenshots, motion clips, JSON timelines and geometry.
- Local review build ZIP: extracted files run from a localhost static server. Open START-HERE.txt for the review address and controls.
- Existing deck regression ZIP: exact-candidate build, static suites and S15–S19 browser checks.

[QA run](https://github.com/$repo/actions/runs/$GITHUB_RUN_ID)
EOF
gh release create "$tag" "${files[@]}" --repo "$repo" --target "$GITHUB_SHA" --prerelease --latest=false \
  --title "S22 isolated review and verified evidence" --notes-file "$scratch/notes.md"
gh api "repos/$repo/releases/tags/$tag" > "$scratch/release.json"
jq -e --slurpfile expected "$scratch/actions.json" '
  . as $release | .prerelease and (.draft == false) and (.assets | length == 3) and
  all(.assets[]; . as $asset | any($expected[0].artifacts[];
    ($asset.name == (.name + ".zip")) and ($asset.size == .size_in_bytes) and
    ($asset.digest == .digest) and ($asset.state == "uploaded")))
' "$scratch/release.json" > /dev/null
test "$(gh api "repos/$repo/git/ref/tags/$tag" --jq .object.sha)" = "$GITHUB_SHA"
jq -r .html_url "$scratch/release.json"
