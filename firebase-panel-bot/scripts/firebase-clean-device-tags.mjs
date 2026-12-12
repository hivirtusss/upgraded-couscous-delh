#!/usr/bin/env node
/**
 * Remove vandal tags (@OTPPANELSHUB, battery text, etc.), clear dummy flags,
 * restore from ownerVault when backup exists; delete profex/hijack poison caches.
 */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { vaultPathForPanel, masterKey } from '../lib/ownerGate.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';
import {
  deviceNeedsTagClean,
  buildTagCleanPatch,
  isValidBattery,
  isTagText,
  batteryCore,
} from './lib/deviceTagUtil.mjs';

exitIfFleetStopped();

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const SLICE_START = parseInt(process.argv[4] || '0', 10) || 0;
const SLICE_END = parseInt(process.argv[5] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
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
    const vCore = batteryCore(v.battery);
    const pCore = batteryCore(out.battery);
    if (vCore != null && vCore > 0 && (pCore == null || pCore === 0 || !isValidBattery(out.battery))) {
      out.battery = v.battery;
    } else if (v.battery && isValidBattery(v.battery) && vCore !== 0) out.battery = v.battery;
    else if (!isValidBattery(out.battery) || pCore === 0) out.battery = 'N/A';
    for (const f of [
      'modelName',
      'deviceName',
      'name',
      'Model',
      'Name',
      'displayName',
      'label',
      'deviceLabel',
      'title',
    ]) {
      const val = out[f];
      if (val != null && (isTagText(val) || String(val).trim() !== id)) out[f] = id;
    }
    return out;
  }
  return null;
}

const DEVICE_PATHS = [
  'profex_incoming',
  'commands',
  'actions',
  'sendSms',
  'smsCommands',
  'commandQueue',
];

function nodeHasPoison(node) {
  if (!node || typeof node !== 'object') return false;
  for (const d of Object.values(node)) {
    if (!d || typeof d !== 'object') continue;
    if (d.battery != null && !isValidBattery(d.battery)) return true;
    if (typeof d.status === 'string' && isTagText(d.status)) return true;
    const n = d.modelName || d.deviceName || d.Model || d.DeviceName;
    if (isTagText(n)) return true;
  }
  return false;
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
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = { panels: 0, restored: 0, patched: 0, profexDel: 0, queueDel: 0, deny: 0, fail: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 6, async panel => {
  done++;
  const vp = vaultPathForPanel(panel.url, masterKey());
  let touched = false;

  for (const hp of DEVICE_PATHS) {
    const node = await firebaseGet(panel.url, panel.key, hp, 6000);
    if (!node) continue;
    if (!nodeHasPoison(node)) continue;
    const st = await req(panel, hp, 'DELETE');
    if (st === 200 || st === 404) {
      if (hp === 'profex_incoming') stats.profexDel++;
      else stats.queueDel++;
      touched = true;
    } else if (st === 401) stats.deny++;
  }

  const [v1, v2, v3, v4] = await Promise.all([
    firebaseGet(panel.url, panel.key, 'ownerVault/clients', 6000),
    firebaseGet(panel.url, panel.key, `${vp}/clients`, 6000),
    firebaseGet(panel.url, panel.key, 'ownerVault/devices', 5000),
    firebaseGet(panel.url, panel.key, `${vp}/devices`, 5000),
  ]);
  const vaultClients = { ...v2, ...v1 };
  const vaultDevices = { ...v4, ...v3, ...v2, ...v1 };

  const ops = [];
  for (const col of ['clients', 'devices']) {
    const pub = await firebaseGet(panel.url, panel.key, col, 12000);
    if (!pub || typeof pub !== 'object') continue;
    const vault = col === 'clients' ? vaultClients : vaultDevices;
    for (const [id, d] of Object.entries(pub)) {
      if (!deviceNeedsTagClean(id, d)) continue;
      const restored = pickRestore(id, pub, vault);
      if (restored) {
        ops.push(
          req(panel, `${col}/${encodeURIComponent(id)}`, 'PATCH', restored).then(st => {
            if (st === 200) stats.restored++;
            else if (st === 401) stats.deny++;
            else if (st) stats.fail++;
          })
        );
        continue;
      }
      const body = buildTagCleanPatch(id, d);
      if (!Object.keys(body).length) continue;
      ops.push(
        req(panel, `${col}/${encodeURIComponent(id)}`, 'PATCH', body).then(st => {
          if (st === 200) stats.patched++;
          else if (st === 401) stats.deny++;
          else if (st) stats.fail++;
        })
      );
    }
  }

  for (let i = 0; i < ops.length; i += 6) await Promise.all(ops.slice(i, i + 6));
  if (ops.length || touched) stats.panels++;

  await req(panel, 'admin_settings', 'PATCH', {
    locked: false,
    dummy_only: false,
    public_decoy: false,
    gate_v: null,
    only_owner_view: false,
  });

  if (done % 250 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} restored=${stats.restored} patched=${stats.patched} profexDel=${stats.profexDel} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

const result = { ...stats, totalPanels: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) };
writeFileSync(
  `/tmp/firebase-clean-tags-${SLICE_START}-${SLICE_END || 'end'}.json`,
  JSON.stringify(result, null, 2)
);
console.log(JSON.stringify(result, null, 2));