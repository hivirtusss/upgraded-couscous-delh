#!/usr/bin/env node
import './_DISABLED.mjs';

/** One pass: shield (dummy public) + owner chat + force offline all devices. */
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const env = {
  ...process.env,
  PANEL_OWNER_TELEGRAM_ID: process.env.PANEL_OWNER_TELEGRAM_ID || '7922581508',
  OWNER_CHAT_ID: process.env.OWNER_CHAT_ID || '7922581508',
};

function run(script) {
  return new Promise((resolve, reject) => {
    const p = spawn('node', [join(__dirname, script), INPUT], { env, stdio: 'inherit' });
    p.on('exit', c => (c === 0 ? resolve() : reject(new Error(`${script} exit ${c}`))));
  });
}

console.log('LOCK ALL 7386 — shield pass');
await run('firebase-7386-shield.mjs');
console.log('LOCK ALL 7386 — owner chat pass');
await run('set-owner-chat-all-devices.mjs');
console.log('LOCK ALL 7386 — shield pass 2 (overwrite phone online)');
await run('firebase-7386-shield.mjs');
console.log('DONE lock-all-firebase-7386');