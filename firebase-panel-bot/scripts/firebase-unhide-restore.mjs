#!/usr/bin/env node
/** Restore clients/devices from ownerVault + hidden vault — undo public dummy hide. */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { vaultPathForPanel, masterKey } from '../lib/ownerGate.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const SLICE_START = parseInt(process.argv[4] || '0', 10) || 0;
const SLICE_END = parseInt(process.argv[5] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

function isDummyOnly(d) {
  return d?.dummy === true && d?.status === false && String(d?.battery || '') === 'N/A';
}

function pickRestore(id, pub, vault) {
  const v = vault?.[id];
  const p = pub?.[id];
  if (v && typeof v === 'object' && Object.keys(v).length > 2) {
    const out = { ...p, ...v };
    delete out.dummy;
    delete out.publicShield;
    delete out.offline;
    delete out.locked;
    delete out._note;
    delete out.accessLock;
    if (out.status === false && v.status === true) out.status = true;
    if (v.battery && v.battery !== 'N/A') out.battery = v.battery;
    return out;
  }
  if (p && isDummyOnly(p)) return null;
  if (p) {
    const out = { ...p };
    delete out.dummy;
    delete out.publicShield;
    return out;
  }
  return null;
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
      signal: AbortSignal.timeout(22000),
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
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = { restored: 0, skipped: 0, deny: 0, panels: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 4, async panel => {
  done++;
  const vp = vaultPathForPanel(panel.url, masterKey());
  const [pubClients, pubDevices, v1, v2, v3, v4] = await Promise.all([
    firebaseGet(panel.url, panel.key, 'clients', 12000),
    firebaseGet(panel.url, panel.key, 'devices', 8000),
    firebaseGet(panel.url, panel.key, 'ownerVault/clients', 8000),
    firebaseGet(panel.url, panel.key, `${vp}/clients`, 8000),
    firebaseGet(panel.url, panel.key, `${vp}/devices`, 6000),
    firebaseGet(panel.url, panel.key, 'ownerVault/devices', 6000),
  ]);
  const vaultClients = { ...v3, ...v1 };
  const vaultDevices = { ...v4, ...v2, ...v3, ...v1 };

  const ops = [];
  let local = 0;
  for (const col of ['clients', 'devices']) {
    const pub = col === 'clients' ? pubClients : pubDevices;
    const vault = col === 'clients' ? vaultClients : vaultDevices;
    if (!pub) continue;
    for (const id of Object.keys(pub)) {
      const body = pickRestore(id, pub, vault);
      if (!body) {
        stats.skipped++;
        continue;
      }
      ops.push(
        req(panel, `${col}/${encodeURIComponent(id)}`, 'PATCH', body).then(st => {
          if (st === 200) {
            stats.restored++;
            local++;
          } else if (st === 401) stats.deny++;
        })
      );
    }
  }
  for (let i = 0; i < ops.length; i += 8) await Promise.all(ops.slice(i, i + 8));
  if (local) stats.panels++;

  await req(panel, 'admin_settings', 'PATCH', {
    locked: false,
    dummy_only: false,
    public_decoy: false,
    gate_v: null,
    only_owner_view: false,
  });

  if (done % 350 === 0 || done === panels.length) {
    console.log(`prog ${done}/${panels.length} restored=${stats.restored} skip=${stats.skipped} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
});

const result = {
  ...stats,
  total: panels.length,
  sliceStart: SLICE_START,
  sliceEnd: SLICE_END || null,
  seconds: ((Date.now() - t0) / 1000).toFixed(0),
};
writeFileSync(
  `/tmp/firebase-unhide-result-${SLICE_START}-${SLICE_END || 'end'}.json`,
  JSON.stringify(result, null, 2)
);
console.log(JSON.stringify(stats, null, 2));