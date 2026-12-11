#!/usr/bin/env node
/** One batch: deep device clean + spam SMS purge + unlock. */
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const input = process.argv[2] || '/tmp/owner-panels.json';
const start = process.argv[3] || '0';
const end = process.argv[4] || '0';

function run(script, args) {
  return new Promise((resolve, reject) => {
    const p = spawn('node', [join(__dirname, script), ...args], {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
    });
    p.on('exit', c => (c === 0 ? resolve() : reject(new Error(`${script} exit ${c}`))));
  });
}

await run('firebase-deep-clean-all.mjs', [input, '', start, end]);
await run('firebase-unlock-all.mjs', [input, start, end]);
await run('firebase-clean-messages-all.mjs', [input, '', start, end]);