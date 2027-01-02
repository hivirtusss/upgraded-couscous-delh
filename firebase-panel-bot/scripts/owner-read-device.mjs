#!/usr/bin/env node
/** Owner only: read real device from hidden vault path (no Firebase console secret). */
import { readFileSync } from 'fs';
import { vaultPathForPanel } from '../lib/ownerGate.mjs';
import { normalizeFirebaseUrl } from '../lib/panelCore.mjs';

const gatedFile = process.argv[2] || '/tmp/owner-panels-gated.json';
const panelUrl = process.argv[3];
const deviceId = process.argv[4];
if (!panelUrl || !deviceId) {
  console.error('Usage: owner-read-device.mjs [gated.json] <firebase-url> <deviceId>');
  process.exit(1);
}

const url = normalizeFirebaseUrl(panelUrl);
let vaultPath = vaultPathForPanel(url);
try {
  const g = JSON.parse(readFileSync(gatedFile, 'utf8'));
  const row = g.panels?.find(p => normalizeFirebaseUrl(p.url) === url);
  if (row?.vaultPath) vaultPath = row.vaultPath;
} catch {}

const paths = [
  `${url}/${vaultPath}/clients/${encodeURIComponent(deviceId)}.json`,
  `${url}/${vaultPath}/clients/${encodeURIComponent(deviceId)}.json`,
  `${url}/clients/${encodeURIComponent(deviceId)}.json`,
];
for (const p of paths) {
  const r = await fetch(p, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) continue;
  const j = await r.json();
  if (j && (j.status === true || j.battery || j.mobNo)) {
    console.log(JSON.stringify({ source: p, device: j }, null, 2));
    process.exit(0);
  }
}
console.log(JSON.stringify({ error: 'No real device data found', vaultPath, publicIsDummy: true }));