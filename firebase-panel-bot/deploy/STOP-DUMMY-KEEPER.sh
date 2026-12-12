#!/bin/bash
# Run on your VPS if devices keep flipping back to dummy / locks.
# Kills the old hide automation (NOT the clean scripts).
pkill -f 'firebase-shield-keeper' 2>/dev/null
pkill -f 'firebase-dummy-all' 2>/dev/null
pkill -f 'apply-owner-gate-no-secret' 2>/dev/null
pkill -f 'firebase-7386-shield' 2>/dev/null
pkill -f 'lock-all-firebase-7386' 2>/dev/null
echo "Stopped dummy keeper scripts if any were running."