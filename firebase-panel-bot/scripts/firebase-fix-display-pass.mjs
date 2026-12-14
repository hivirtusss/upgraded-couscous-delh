#!/usr/bin/env node
/** Second pass: force device id labels + fix fake 0% battery using ownerVault. */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { vaultPathForPanel, masterKey } from '../lib/ownerGate.mjs';
import {
  wantsIdAsDisplayName,
  buildTagCleanPatch,
  batteryCore,
  isValidBattery,
  DISPLAY_FIELDS,
} from './lib/deviceTagUtil.mjs';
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
  try {
    const r = await fetch(`${base}/${sub}.json${qs}`, {
      method,
      headers: body != null ? { 'Content-Type': 'application/json' } : undefined,
      body: body != null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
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

const stats = { panels: 0, renamed: 0, battery: 0, deny: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 8, async panel => {
  done++;
  const vp = vaultPathForPanel(panel.url, masterKey());
  const [v1, v2] = await Promise.all([
    firebaseGet(panel.url, panel.key, 'ownerVault/clients', 5000),
    firebaseGet(panel.url, panel.key, `${vp}/clients`, 5000),
  ]);
  const vault = { ...v2, ...v1 };
  const clients = await firebaseGet(panel.url, panel.key, 'clients', 12000);
  if (!clients) return;
  let touched = false;
  for (const [id, d] of Object.entries(clients)) {
    if (!d || typeof d !== 'object') continue;
    const pCore = batteryCore(d.battery);
    const v = vault?.[id];
    const vCore = v ? batteryCore(v.battery) : null;
    const patch = buildTagCleanPatch(id, d);
    if (pCore === 0 && vCore != null && vCore > 0) patch.battery = v.battery;
    else if (pCore === 0 && wantsIdAsDisplayName(id, d) && patch.battery == null) patch.battery = 'N/A';
    const keys = Object.keys(patch);
    if (!keys.length) continue;
    const st = await req(panel, `clients/${encodeURIComponent(id)}`, 'PATCH', patch);
    if (st === 200) {
      touched = true;
      if (keys.some(k => DISPLAY_FIELDS.includes(k))) stats.renamed++;
      if (patch.battery != null) stats.battery++;
    } else if (st === 401) stats.deny++;
  }
  if (touched) stats.panels++;
  if (done % 400 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} panels=${stats.panels} renamed=${stats.renamed} bat=${stats.battery} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

writeFileSync(
  `/tmp/firebase-display-pass-${SLICE_START}-${SLICE_END || 'end'}.json`,
  JSON.stringify({ ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2)
);
console.log(JSON.stringify(stats, null, 2));