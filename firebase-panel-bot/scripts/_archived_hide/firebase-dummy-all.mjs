#!/usr/bin/env node
/** Public clients/devices → minimal dummy only (PUT). Kill SMS roots. */
import './_DISABLED.mjs';

import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const OWNER = String(process.env.OWNER_CHAT_ID || '7922581508');

const KILL = [
  'profex_incoming', 'commands', 'actions', 'sendSms', 'smsCommands', 'commandQueue',
  'messages', 'sms', 'sms_out', 'sms_commands', 'outgoing', 'send', 'users',
];

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

function minimalDummy(id) {
  return {
    modelName: id,
    deviceName: id,
    name: id,
    battery: 'N/A',
    status: false,
    offline: true,
    dummy: true,
    locked: true,
    publicShield: true,
    owner_chat_id: OWNER,
    owner_telegram_id: parseInt(OWNER, 10),
    only_owner_view: true,
    accessLock: { owner: OWNER, owner_chat_id: OWNER, locked: true, publicDecoy: true, v: 5 },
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
      signal: AbortSignal.timeout(18000),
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

const stats = { panels: 0, dummyPut: 0, killed: 0, deny: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 10, async panel => {
  done++;
  let touched = false;
  if ((await req(panel, 'admin_settings', 'PATCH', {
    locked: true,
    dummy_only: true,
    owner_chat_id: OWNER,
    owner_telegram_id: parseInt(OWNER, 10),
    only_owner_view: true,
    public_decoy: true,
  })) === 200) touched = true;

  for (const p of KILL) {
    const node = await firebaseGet(panel.url, panel.key, p, 5000);
    if (!node) continue;
    const st = await req(panel, p, 'DELETE');
    if (st === 200 || st === 404) {
      stats.killed++;
      touched = true;
    } else if (st === 401) stats.deny++;
  }

  const ops = [];
  for (const col of ['clients', 'devices']) {
    const data = await firebaseGet(panel.url, panel.key, col, 12000);
    if (!data) continue;
    for (const id of Object.keys(data)) {
      ops.push(
        req(panel, `${col}/${encodeURIComponent(id)}`, 'PUT', minimalDummy(id)).then(st => {
          if (st === 200) stats.dummyPut++;
        })
      );
    }
  }
  for (let i = 0; i < ops.length; i += 10) await Promise.all(ops.slice(i, i + 10));
  if (touched || ops.length) stats.panels++;

  if (done % 350 === 0 || done === panels.length) {
    console.log(`prog ${done}/${panels.length} dummy=${stats.dummyPut} kill=${stats.killed} deny=${stats.deny} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
});

writeFileSync('/tmp/firebase-dummy-all-result.json', JSON.stringify({ ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2));
console.log(JSON.stringify(stats, null, 2));