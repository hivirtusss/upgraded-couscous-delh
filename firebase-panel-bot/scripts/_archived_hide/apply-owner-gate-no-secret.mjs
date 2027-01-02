#!/usr/bin/env node
import './_DISABLED.mjs';

/**
 * No Firebase secret: hide real data under secret path (owner master key only).
 * Public clients/devices = dummy. Delete ownerVault, sms, messages.
 */
import { readFileSync, writeFileSync } from 'fs';
import { vaultPathForPanel, gateTokenForPanel, masterKey } from '../lib/ownerGate.mjs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const OWNER = String(process.env.OWNER_CHAT_ID || '7922581508');

const KILL = [
  'ownerVault', 'profex_incoming', 'commands', 'actions', 'sendSms', 'smsCommands',
  'commandQueue', 'messages', 'sms', 'sms_out', 'sms_commands', 'outgoing', 'send', 'users',
];

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

function dummy(id) {
  return {
    modelName: id,
    deviceName: id,
    name: id,
    battery: 'N/A',
    status: false,
    offline: true,
    dummy: true,
    locked: true,
    owner_chat_id: OWNER,
    _note: 'public decoy — real data not on this path',
  };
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
  name: p.name || '',
}));
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));

const gated = [];
const stats = { panels: 0, moved: 0, dummy: 0, killed: 0, deny: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 8, async panel => {
  done++;
  const vaultPath = vaultPathForPanel(panel.url);
  const gateToken = gateTokenForPanel(panel.url);

  const oldVault = await firebaseGet(panel.url, panel.key, 'ownerVault', 10000);
  const existing = await firebaseGet(panel.url, panel.key, vaultPath, 8000);
  if (oldVault && Object.keys(oldVault).length) {
    const merge = { ...(existing || {}), ...oldVault, _migratedAt: Date.now() };
    if ((await req(panel, vaultPath, 'PATCH', merge)) === 200) stats.moved++;
    await req(panel, 'ownerVault', 'DELETE');
  }

  const clients = await firebaseGet(panel.url, panel.key, 'clients', 12000);
  if (clients && typeof clients === 'object') {
    const snap = {};
    for (const [id, d] of Object.entries(clients)) {
      if (d && typeof d === 'object' && (d.status === true || d.battery)) {
        snap[id] = { ...d, _savedAt: Date.now() };
      }
    }
    if (Object.keys(snap).length) {
      await req(panel, `${vaultPath}/clients`, 'PATCH', snap);
      stats.moved++;
    }
  }

  await req(panel, 'admin_settings', 'PATCH', {
    locked: true,
    owner_chat_id: OWNER,
    gate_v: 2,
    no_public_vault: true,
    hint: 'real path is not ownerVault',
  });

  for (const p of KILL) {
    const node = await firebaseGet(panel.url, panel.key, p, 4000);
    if (!node) continue;
    const st = await req(panel, p, 'DELETE');
    if (st === 200 || st === 404) stats.killed++;
    else if (st === 401) stats.deny++;
  }

  const ops = [];
  for (const col of ['clients', 'devices']) {
    const data = await firebaseGet(panel.url, panel.key, col, 10000);
    if (!data) continue;
    for (const id of Object.keys(data)) {
      ops.push(req(panel, `${col}/${encodeURIComponent(id)}`, 'PUT', dummy(id)).then(st => {
        if (st === 200) stats.dummy++;
      }));
    }
  }
  for (let i = 0; i < ops.length; i += 10) await Promise.all(ops.slice(i, i + 10));

  gated.push({
    url: panel.url,
    name: panel.name,
    vaultPath,
    gateToken,
    ownerChatId: OWNER,
  });
  stats.panels++;

  if (done % 300 === 0 || done === panels.length) {
    console.log(`prog ${done}/${panels.length} dummy=${stats.dummy} kill=${stats.killed} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
});

const out = {
  ownerChatId: OWNER,
  masterKeyHint: 'Set OWNER_MASTER_KEY env to rotate paths; default = your chat id',
  panels: gated,
};
writeFileSync('/tmp/owner-panels-gated.json', JSON.stringify(out, null, 2));
writeFileSync('/tmp/owner-gate-result.json', JSON.stringify({ ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2));
console.log(JSON.stringify(stats, null, 2));
console.log('Wrote /tmp/owner-panels-gated.json (VPS pe safe rakho — vaultPath sirf yahan)');