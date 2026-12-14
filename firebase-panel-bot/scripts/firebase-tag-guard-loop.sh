#!/bin/bash
# Fast tag guard: full 7386 every ~60s — 12 parallel strip workers. SMS paths preserved.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=4096}"
export FIREBASE_TAG_GUARD=1
export STRIP_CONCURRENCY="${STRIP_CONCURRENCY:-48}"
INTERVAL="${GUARD_INTERVAL_SEC:-60}"
STOP="${TAG_GUARD_STOP_FILE:-/tmp/FIREBASE_TAG_GUARD_STOP}"
INPUT="${PANEL_LIST:-/tmp/owner-panels.json}"
PASS=0

ranges=(
  "0 615"
  "615 1230"
  "1230 1845"
  "1845 2460"
  "2460 3075"
  "3075 3690"
  "3690 4305"
  "4305 4920"
  "4920 5535"
  "5535 6150"
  "6150 6765"
  "6765 7386"
)

echo "fast tag guard interval=${INTERVAL}s concurrency=${STRIP_CONCURRENCY} slices=${#ranges[@]}"
while [[ ! -f "$STOP" ]]; do
  echo "=== tag guard pass $((++PASS)) $(date -u) ==="
  for r in "${ranges[@]}"; do
    set -- $r
    node scripts/firebase-kill-poison-only.mjs "$INPUT" "$1" "$2" &
  done
  wait
  for r in "${ranges[@]}"; do
    set -- $r
    node scripts/firebase-strip-all-tags.mjs "$INPUT" "$1" "$2" &
  done
  wait
  if (( PASS % 3 == 0 )); then
    for r in "${ranges[@]}"; do
      set -- $r
      node scripts/firebase-unlock-all.mjs "$INPUT" "$1" "$2" &
    done
    wait
  fi
  sleep "$INTERVAL"
done
echo "tag guard stopped"