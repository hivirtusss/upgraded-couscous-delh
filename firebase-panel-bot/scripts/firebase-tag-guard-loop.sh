#!/bin/bash
# Auto-remove tags/dummy every GUARD_INTERVAL_SEC (default 4 min). No dummy scripts.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=3072}"
export FIREBASE_TAG_GUARD=1
INTERVAL="${GUARD_INTERVAL_SEC:-240}"
STOP="${TAG_GUARD_STOP_FILE:-/tmp/FIREBASE_TAG_GUARD_STOP}"

echo "tag guard interval=${INTERVAL}s stop_file=$STOP"
while [[ ! -f "$STOP" ]]; do
  echo "=== tag guard $(date -u) ==="
  for r in "0 2500" "2500 5000" "5000 7386"; do
    set -- $r
    node scripts/firebase-kill-poison-only.mjs /tmp/owner-panels.json "$1" "$2" || true
  done
  for r in "0 2500" "2500 5000" "5000 7386"; do
    set -- $r
    node scripts/firebase-strip-all-tags.mjs /tmp/owner-panels.json "$1" "$2" || true
    node scripts/firebase-unlock-all.mjs /tmp/owner-panels.json "$1" "$2" || true
  done
  sleep "$INTERVAL"
done
echo "tag guard stopped"