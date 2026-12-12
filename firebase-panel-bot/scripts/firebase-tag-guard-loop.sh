#!/bin/bash
# Fast tag guard — default every 60s, 6 parallel fleet slices. Never touches sendSms roots.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=4096}"
export FIREBASE_TAG_GUARD=1
export STRIP_CONCURRENCY="${STRIP_CONCURRENCY:-32}"
INTERVAL="${GUARD_INTERVAL_SEC:-60}"
STOP="${TAG_GUARD_STOP_FILE:-/tmp/FIREBASE_TAG_GUARD_STOP}"
INPUT="${PANEL_LIST:-/tmp/owner-panels.json}"

echo "fast tag guard interval=${INTERVAL}s concurrency=${STRIP_CONCURRENCY}"
while [[ ! -f "$STOP" ]]; do
  echo "=== tag guard $(date -u) ==="
  for r in "0 1230" "1230 2460" "2460 3690" "3690 4920" "4920 6150" "6150 7386"; do
    set -- $r
    node scripts/firebase-kill-poison-only.mjs "$INPUT" "$1" "$2" &
  done
  wait
  for r in "0 1230" "1230 2460" "2460 3690" "3690 4920" "4920 6150" "6150 7386"; do
    set -- $r
  (
      node scripts/firebase-strip-all-tags.mjs "$INPUT" "$1" "$2"
      node scripts/firebase-unlock-all.mjs "$INPUT" "$1" "$2"
    ) &
  done
  wait
  sleep "$INTERVAL"
done
echo "tag guard stopped"