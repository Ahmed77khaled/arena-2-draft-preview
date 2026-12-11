set -euo pipefail

source_repo=https://github.com/Ahmed77khaled/arena-2.git
legacy_repo=https://github.com/Ahmed77khaled/arena-2-preview.git
refs=$(git ls-remote "$source_repo" refs/heads/main refs/heads/arena/readability-review \
  refs/heads/chatgpt/final-shield-continuity refs/heads/chatgpt/presenter01-s04-s05 "refs/heads/$SOURCE_BRANCH")
require_ref() {
  local expected=$1 path=$2
  test "$(awk -v path="$path" '$2 == path { print $1 }' <<< "$refs")" = "$expected"
}

require_ref e3efc1913f73d83e19ec174ec329634b2df2e7b9 refs/heads/main
require_ref 11ffeb515b207154a11bbc0770ce4f26fc38e267 refs/heads/arena/readability-review
require_ref d0afa2810445f45cc42fe69fa5fb633cdfe89e33 refs/heads/chatgpt/final-shield-continuity
require_ref 20200818fbdfd6bfa37799f91c8ade1a61644bb2 refs/heads/chatgpt/presenter01-s04-s05
require_ref "$SOURCE_SHA" "refs/heads/$SOURCE_BRANCH"
test "$(git ls-remote "$legacy_repo" refs/heads/main | cut -f1)" = "350f174d37a19a30cbcdcfff6fece2c92a5f2545"
printf '%s\n' "$refs"
