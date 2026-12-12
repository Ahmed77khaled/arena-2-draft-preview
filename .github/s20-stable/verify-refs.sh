set -euo pipefail
bash .github/stable-presentation/verify-refs.sh
repo=https://github.com/Ahmed77khaled/arena-2.git
check(){ test "$(git ls-remote "$repo" "refs/heads/$1" | cut -f1)" = "$2"; }
check codex/s10-v4-test-support 9ac5f5eddf1dad73c2492f3e1e6cd84947a0b48c
check chatgpt/s17-saved-v4-importance 721ae93f8cdcbaf46286d652e6eb51ac910f4285
check chatgpt/s16-guided-reading 219b70aaa22f16ce25bce58aac49e6a3c95d8dd5
check chatgpt/s11-sentinalai-training-path c1f6a1e972123b43e44c8fe5913007692f0bc3c5
check chatgpt/s17-stable-route-review 3b8ee9ee7ecfea1c9483320540e0972b5b074943
check chatgpt/s18-v4-integration-clarity d279bf02383d00ca9aebc0179bfba04d0c8513db

check chatgpt/s19-v4-api-clarity 7995a3a2be0b08c6a3638eab9c8140527281de33
check chatgpt/s20-cyber-portal ad18475e39652b1522a4b213866789cd1887f200
