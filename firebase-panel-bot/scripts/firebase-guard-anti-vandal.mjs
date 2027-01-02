#!/usr/bin/env node
/**
 * Fights external tag/dummy bots: delete poison roots + strip clients (never writes dummy).
 * Stops when /tmp/FIREBASE_FLEET_STOP exists or process killed.
 */
import { readFileSync } from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const INTERVAL_SEC = parseInt(process.env.GUARD_INTERVAL_SEC || '90', 10);
const SLICES = [
  ['0', '2500'],
  ['2500', '5000'],
  ['5000', '7386'],
];

function runSlice(start, end) {
  return new Promise(resolve => {
    const p = spawn('node', [join(__dirname, 'firebase-clean-once.mjs'), INPUT, start, end], {
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=3072' },
    });
    p.on('exit', () => resolve());
  });
}

console.log(
  `Anti-vandal guard every ${INTERVAL_SEC}s — strips tags/dummy, deletes profex (NOT dummy scripts)`
);

for (;;) {
  if (existsSync('/tmp/FIREBASE_FLEET_STOP')) {
    console.log('STOP file set — guard exiting');
    break;
  }
  const t = new Date().toISOString();
  console.log(`\n=== guard pass ${t} ===`);
  for (const [a, b] of SLICES) {
    await runSlice(a, b);
  }
  await new Promise(r => setTimeout(r, INTERVAL_SEC * 1000));
}