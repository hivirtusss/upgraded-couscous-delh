#!/usr/bin/env node
/**
 * Delete tag/spam SMS under messages/{deviceId}; restore real inbox from ownerVault when backed up.
 */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { vaultPathForPanel, masterKey } from '../lib/ownerGate.mjs';
import { extractSmsText, isTagSpamMessage } from './lib/smsSpamUtil.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';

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

function cleanMessageMap(node) {
  const out = {};
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if (!isTagSpamMessage(v)) out[k] = v;
  }
  return out;
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
}));
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = {
  panels: 0,
  devices: 0,
  spamDeleted: 0,
  restored: 0,
  deny: 0,
  fail: 0,
  noClients: 0,
};
const t0 = Date.now();
let done = 0;

await mapPool(panels, 6, async panel => {
  done++;
  const vp = vaultPathForPanel(panel.url, masterKey());
  const clients = await firebaseGet(panel.url, panel.key, 'clients', 14000);
  if (!clients || typeof clients !== 'object') {
    stats.noClients++;
    return;
  }

  let local = 0;
  const ids = Object.keys(clients).slice(0, 400);

  for (const deviceId of ids) {
    const msgPath = `messages/${encodeURIComponent(deviceId)}`;
    const pub = await firebaseGet(panel.url, panel.key, msgPath, 12000);
    if (!pub || typeof pub !== 'object') continue;

    stats.devices++;
    for (const [k, v] of Object.entries(pub)) {
      if (!isTagSpamMessage(v)) continue;
      const st = await req(panel, `${msgPath}/${encodeURIComponent(k)}`, 'DELETE');
      if (st === 200 || st === 404) {
        stats.spamDeleted++;
        local++;
      } else if (st === 401) stats.deny++;
      else if (st) stats.fail++;
    }

    const pubAfter = await firebaseGet(panel.url, panel.key, msgPath, 8000);
    const pubCount = pubAfter ? Object.keys(pubAfter).length : 0;
    const goodPub = cleanMessageMap(pubAfter);
    const goodCount = Object.keys(goodPub).length;

    const [v1, v2] = await Promise.all([
      firebaseGet(panel.url, panel.key, `ownerVault/messages/${encodeURIComponent(deviceId)}`, 10000),
      firebaseGet(panel.url, panel.key, `${vp}/messages/${encodeURIComponent(deviceId)}`, 10000),
    ]);
    const backup = cleanMessageMap({ ...(v2 || {}), ...(v1 || {}) });
    const backupCount = Object.keys(backup).length;

    if (backupCount > goodCount && goodCount < Math.max(3, backupCount * 0.25)) {
      const merge = { ...goodPub };
      for (const [k, v] of Object.entries(backup)) {
        if (merge[k]) continue;
        if (isTagSpamMessage(v)) continue;
        merge[k] = v;
      }
      if (Object.keys(merge).length > goodCount) {
        const st = await req(panel, msgPath, 'PATCH', merge);
        if (st === 200) stats.restored += Object.keys(merge).length - goodCount;
        else if (st === 401) stats.deny++;
      }
    }
  }

  if (local) stats.panels++;
  if (done % 250 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} spamDel=${stats.spamDeleted} restored=${stats.restored} deny=${stats.deny} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

writeFileSync(
  `/tmp/firebase-clean-messages-${SLICE_START}-${SLICE_END || 'end'}.json`,
  JSON.stringify({ ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2)
);
console.log(JSON.stringify(stats, null, 2));