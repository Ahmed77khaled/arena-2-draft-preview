set -euo pipefail

SOURCE_SHA="$SOURCE_PARENT" SOURCE_BRANCH=codex/stable-presentation-integration \
  bash .github/stable-presentation/verify-refs.sh
ref=$(git ls-remote https://github.com/Ahmed77khaled/arena-2.git "refs/heads/$SOURCE_BRANCH" | cut -f1)
test "$ref" = "$SOURCE_SHA"
printf 'Verified isolated S10 ref %s\n' "$ref"
