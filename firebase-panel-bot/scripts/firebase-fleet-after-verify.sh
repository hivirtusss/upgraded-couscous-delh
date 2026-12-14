#!/bin/bash
set -e
if [[ -f /tmp/FIREBASE_FLEET_STOP ]]; then
  echo "SKIP: /tmp/FIREBASE_FLEET_STOP set — no auto strip/deep pass"
  exit 0
fi
ROOT="/agent/repos/upgraded-couscous-delh/firebase-panel-bot"
LOG=/tmp/firebase-fleet-final.log
REPORT=/tmp/fleet-final-report.txt

while ! grep -q 'ALL DONE' "$LOG" 2>/dev/null; do
  sleep 90
done

echo "=== post-pass strip $(date -u) ===" | tee -a "$REPORT"
export NODE_OPTIONS="--max-old-space-size=3072"
cd "$ROOT"
for r in "0 1500" "1500 3000" "3000 4500" "4500 6000" "6000 7386"; do
  set -- $r
  echo "strip $1-$2" | tee -a "$REPORT"
  node scripts/firebase-strip-all-tags.mjs /tmp/owner-panels.json "$1" "$2" 2>&1 | tail -3 | tee -a "$REPORT"
  node scripts/firebase-deep-clean-all.mjs /tmp/owner-panels.json "" "$1" "$2" 2>&1 | tail -3 | tee -a "$REPORT"
done

echo "=== scan $(date -u) ===" | tee -a "$REPORT"
node scripts/firebase-scan-device-tags.mjs /tmp/owner-panels.json 0 7386 2>&1 | tee -a "$REPORT"
echo "FINISHED_VERIFY $(date -u)" | tee -a "$REPORT"