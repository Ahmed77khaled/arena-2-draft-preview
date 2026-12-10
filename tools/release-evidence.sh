#!/usr/bin/env bash
set -euo pipefail

repo=Ahmed77khaled/arena-2-draft-preview
test "$GITHUB_REPOSITORY" = "$repo"
[[ "$SOURCE_SHA" =~ ^[a-f0-9]{40}$ ]]
tag="evidence-s22-integrated-${SOURCE_SHA:0:12}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
directory=$(mktemp -d)
gh api "repos/$repo/actions/runs/$GITHUB_RUN_ID/artifacts" > "$directory/artifacts.json"
printf '[]\n' > "$directory/verified.json"
packages=(s22-integrated-draft-evidence s22-integrated-live-verification)
assets=()
for name in "${packages[@]}"; do
  entry=$(jq -ce --arg name "$name" '.artifacts | map(select(.name == $name and .expired == false)) | max_by(.created_at)' "$directory/artifacts.json")
  id=$(jq -r .id <<< "$entry")
  file="$directory/$name.zip"
  gh api "repos/$repo/actions/artifacts/$id/zip" > "$file"
  size=$(stat -c%s "$file")
  digest=$(sha256sum "$file" | cut -d' ' -f1)
  test "$size" = "$(jq -r .size_in_bytes <<< "$entry")"
  test "sha256:$digest" = "$(jq -r .digest <<< "$entry")"
  unzip -tq "$file" >/dev/null
  if [[ "$name" == s22-integrated-draft-evidence ]]; then
    test "$(unzip -p "$file" candidate-sha.txt)" = "$SOURCE_SHA"
  else
    test "$(unzip -p "$file" draft-source.json | jq -r .sha)" = "$SOURCE_SHA"
  fi
  jq --argjson entry "$entry" --arg digest "$digest" --arg name "$name" \
    '. + [{name: $name, id: $entry.id, bytes: $entry.size_in_bytes, sha256: $digest, expiresUtc: $entry.expires_at}]' \
    "$directory/verified.json" > "$directory/next.json"
  mv "$directory/next.json" "$directory/verified.json"
  assets+=("$file")
done
branch=codex/qa-evidence
scratch="$directory/evidence-branch"
if git ls-remote --exit-code origin "refs/heads/$branch" >/dev/null; then
  git fetch --no-tags origin "refs/heads/$branch"
  git worktree add --detach "$scratch" FETCH_HEAD
else
  git worktree add --detach "$scratch" HEAD
  git -C "$scratch" switch --orphan s22-public-safe-evidence
fi
git -C "$scratch" config user.name github-actions
git -C "$scratch" config user.email '41898282+github-actions[bot]@users.noreply.github.com'
path="EVIDENCE/s22-integrated-draft-review/$SOURCE_SHA/$GITHUB_RUN_ID"
mkdir -p "$scratch/$path"
jq -n --arg sourceSha "$SOURCE_SHA" --arg workflowSha "$GITHUB_SHA" --arg liveUrl "$PAGE_URL" \
  --arg tag "$tag" --arg runId "$GITHUB_RUN_ID" --arg plannedStatus "pending" \
  --slurpfile artifacts "$directory/verified.json" \
  '{sourceSha:$sourceSha, workflowSha:$workflowSha, liveUrl:$liveUrl, runId:($runId|tonumber), releaseTag:$tag, rebuiltResults:$plannedStatus, archives:$artifacts[0]}' \
  > "$scratch/$path/manifest.json"
git -C "$scratch" add -- "$path/manifest.json"
git -C "$scratch" diff --cached --check
git -C "$scratch" commit -m 'Record verified S22 integrated browser and live-review archive digests'
evidence_sha=$(git -C "$scratch" rev-parse HEAD)
git -C "$scratch" tag "$tag" "$evidence_sha"
git -C "$scratch" push --atomic origin "$evidence_sha:refs/heads/$branch" "refs/tags/$tag"
test "$(git -C "$scratch" ls-remote origin "refs/tags/$tag" | cut -f1)" = "$evidence_sha"
cat > "$directory/release-notes.md" <<EOF
Public-safe QA evidence for S22 integrated source $SOURCE_SHA. The build pins a design-only draft. Rebuilt results remain pending.

- Live review: $PAGE_URL
- Actions run: https://github.com/$repo/actions/runs/$GITHUB_RUN_ID
- Evidence commit: $evidence_sha
EOF
gh release create "$tag" "${assets[@]}" --repo "$repo" --verify-tag --prerelease --latest=false \
  --title "S22 integrated draft review evidence" --notes-file "$directory/release-notes.md"
release_id=$(gh api "repos/$repo/releases/tags/$tag" --jq .id)
gh api "repos/$repo/releases/$release_id" > "$directory/release.json"
jq -e --slurpfile expected "$directory/verified.json" '
  . as $release | .prerelease and (.draft == false) and
  all($expected[0][]; . as $file |
    any($release.assets[]; .name == ($file.name + ".zip") and
      .size == $file.bytes and .digest == ("sha256:" + $file.sha256) and .state == "uploaded"))
' "$directory/release.json" >/dev/null
printf 'Evidence commit %s\n' "$evidence_sha"
jq -r .html_url "$directory/release.json"
