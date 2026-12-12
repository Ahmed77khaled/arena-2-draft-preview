set -euo pipefail
bash .github/s20-stable/verify-refs.sh
test "$(git ls-remote https://github.com/Ahmed77khaled/arena-2.git refs/heads/chatgpt/s21-cyber-handoff | cut -f1)" = "76ae8767a9f593f1b6238bf8c484934d92fbf9a9"
