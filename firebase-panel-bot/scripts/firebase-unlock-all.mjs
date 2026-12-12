#!/usr/bin/env node
/** Clear lock flags on all panels; never touch messages/ (incoming SMS). */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';

exitIfFleetStopped();

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const SLICE_START = parseInt(process.argv[3] || '0', 10) || 0;
const SLICE_END = parseInt(process.argv[4] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

async function req(panel, sub, method, body) {
  const base = normalizeFirebaseUrl(panel.url);
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
  const path = sub ? `${sub}.json` : '.json';
  try {
    const r = await fetch(`${base}/${path}${qs}`, {
      method,
      headers: body != null ? { 'Content-Type': 'application/json' } : undefined,
      body: body != null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    return r.status;
  } catch {
    return 0;
  }
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
}));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = { panels: 0, devices: 0, deny: 0 };
const t0 = Date.now();
let done = 0;

const ADMIN_UNLOCK = {
  locked: false,
  dummy_only: false,
  public_decoy: false,
  gate_v: null,
  only_owner_view: false,
  accessLock: false,
  sms_blocked: false,
  block_sms: false,
};

const DEVICE_UNLOCK = {
  locked: null,
  dummy: null,
  publicShield: null,
  accessLock: null,
  offline: null,
  only_owner_view: null,
  sms_blocked: null,
};

const CONC = Math.min(48, parseInt(process.env.STRIP_CONCURRENCY || '28', 10) || 28);
await mapPool(panels, CONC, async panel => {
  done++;
  const st = await req(panel, 'admin_settings', 'PATCH', ADMIN_UNLOCK);
  if (st === 401) stats.deny++;

  const clients = await firebaseGet(panel.url, panel.key, 'clients', 12000);
  if (!clients) return;
  let local = 0;
  for (const id of Object.keys(clients)) {
    const d = clients[id];
    if (!d || typeof d !== 'object') continue;
    if (!d.locked && !d.dummy && !d.publicShield && !d.accessLock) continue;
    const rs = await req(panel, `clients/${encodeURIComponent(id)}`, 'PATCH', DEVICE_UNLOCK);
    if (rs === 200) {
      stats.devices++;
      local++;
    } else if (rs === 401) stats.deny++;
  }
  if (local) stats.panels++;
  if (done % 500 === 0 || done === panels.length) {
    console.log(`prog ${done}/${panels.length} unlocked=${stats.devices} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
});

writeFileSync(
  `/tmp/firebase-unlock-${SLICE_START}-${SLICE_END || 'end'}.json`,
  JSON.stringify({ ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2)
);
console.log(JSON.stringify(stats, null, 2));