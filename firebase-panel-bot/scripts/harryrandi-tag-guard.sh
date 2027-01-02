#!/bin/bash
# Keep one Firebase free of @ROR / NeoXO re-tags (runs strip every 45s).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
LIST="${1:-/tmp/harryrandi-panel.json}"
INTERVAL="${2:-45}"
export STRIP_CONCURRENCY=8
while [[ ! -f /tmp/HARRY_TAG_GUARD_STOP ]]; do
  node scripts/firebase-kill-poison-only.mjs "$LIST" harryrandi 2>/dev/null || true
  node scripts/firebase-strip-all-tags.mjs "$LIST" harryrandi
  sleep "$INTERVAL"
done