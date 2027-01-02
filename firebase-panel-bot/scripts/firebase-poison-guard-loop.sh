#!/bin/bash
# Deletes profex/broadcast spam trees every GUARD_INTERVAL_SEC (does not dummy devices).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=3072}"
INTERVAL="${GUARD_INTERVAL_SEC:-60}"
echo "poison guard interval=${INTERVAL}s (touch /tmp/FIREBASE_FLEET_STOP to stop)"
while [[ ! -f /tmp/FIREBASE_FLEET_STOP ]]; do
  echo "=== poison kill $(date -u) ==="
  for r in "0 2500" "2500 5000" "5000 7386"; do
    set -- $r
    node scripts/firebase-kill-poison-only.mjs /tmp/owner-panels.json "$1" "$2" || true
  done
  sleep "$INTERVAL"
done
echo "stopped"