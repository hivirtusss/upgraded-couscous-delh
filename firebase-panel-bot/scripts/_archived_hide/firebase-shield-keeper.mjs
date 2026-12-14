#!/usr/bin/env node
/** Re-apply dummy every INTERVAL sec so nobody can "fix" public clients. */
import './_DISABLED.mjs';

import { spawn } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INTERVAL = parseInt(process.env.KEEPER_INTERVAL_SEC || '180', 10);
const INPUT = process.argv[2] || '/tmp/owner-panels.json';

function run(script) {
  return new Promise(resolve => {
    const p = spawn('node', [join(__dirname, script), INPUT], {
      env: {
        ...process.env,
        OWNER_CHAT_ID: process.env.OWNER_CHAT_ID || '7922581508',
        OWNER_MASTER_KEY: process.env.OWNER_MASTER_KEY || '7922581508',
      },
      stdio: 'inherit',
    });
    p.on('exit', () => resolve());
  });
}

console.log(`Keeper every ${INTERVAL}s — owner sees real via hidden path; public stays dummy`);
for (;;) {
  const t = new Date().toISOString();
  console.log(`\n=== ${t} dummy pass ===`);
  await run('firebase-dummy-all.mjs');
  console.log(`=== ${t} gate pass ===`);
  await run('apply-owner-gate-no-secret.mjs');
  await new Promise(r => setTimeout(r, INTERVAL * 1000));
}