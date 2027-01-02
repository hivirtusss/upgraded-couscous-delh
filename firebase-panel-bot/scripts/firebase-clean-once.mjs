#!/usr/bin/env node
/** One panel slice: kill poison caches → deep strip → unlock (no dummy, no loop). */
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const input = process.argv[2] || '/tmp/owner-panels.json';
const start = process.argv[3] || '0';
const end = process.argv[4] || '0';

function run(script, extra = []) {
  return new Promise((resolve, reject) => {
    const p = spawn('node', [join(__dirname, script), input, ...extra], {
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=3072' },
    });
    p.on('exit', c => (c === 0 ? resolve() : reject(new Error(`${script} exit ${c}`))));
  });
}

await run('firebase-deep-clean-all.mjs', ['', start, end]);
await run('firebase-strip-all-tags.mjs', [start, end]);
await run('firebase-unlock-all.mjs', [start, end]);
console.log(JSON.stringify({ ok: true, slice: [start, end] }));