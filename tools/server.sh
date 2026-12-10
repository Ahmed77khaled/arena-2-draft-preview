#!/usr/bin/env bash
wait_for_preview() {
  local url=$1
  for attempt in {1..50}; do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then return 0; fi
    sleep 0.2
  done
  printf 'Preview unavailable at %s\n' "$url" >&2
  return 1
}
