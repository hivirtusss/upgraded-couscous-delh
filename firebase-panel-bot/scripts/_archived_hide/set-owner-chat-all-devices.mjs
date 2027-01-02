#!/usr/bin/env node
/** Owner chat ID on every device under clients + devices (all panels). */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const CHAT_ID = String(process.env.OWNER_CHAT_ID || process.env.PANEL_OWNER_TELEGRAM_ID || '7922581508');

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

const devicePatch = {
  owner_chat_id: CHAT_ID,
  owner_telegram_id: parseInt(CHAT_ID, 10),
  ownerTelegramId: CHAT_ID,
  viewer_id: CHAT_ID,
  accessLock: {
    owner: CHAT_ID,
    owner_chat_id: CHAT_ID,
    locked: true,
    private: true,
    only_owner_view: true,
    v: 4,
  },
};

const adminPatch = {
  owner_chat_id: CHAT_ID,
  owner_telegram_id: parseInt(CHAT_ID, 10),
  allowed_telegram_ids: { [CHAT_ID]: true },
  allowed_chat_ids: { [CHAT_ID]: true },
  only_owner_view: true,
  locked: true,
};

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

const stats = { panels: 0, devices: 0, admin: 0, deny: 0, fail: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 10, async panel => {
  done++;
  let local = 0;
  if ((await req(panel, 'admin_settings', 'PATCH', adminPatch)) === 200) stats.admin++;

  const ops = [];
  for (const col of ['clients', 'devices']) {
    const data = await firebaseGet(panel.url, panel.key, col, 12000);
    if (!data || typeof data !== 'object') continue;
    for (const id of Object.keys(data)) {
      ops.push(
        req(panel, `${col}/${encodeURIComponent(id)}`, 'PATCH', devicePatch).then(st => {
          if (st === 200) {
            stats.devices++;
            local++;
          } else if (st === 401) stats.deny++;
          else if (st) stats.fail++;
        })
      );
    }
  }
  for (let i = 0; i < ops.length; i += 12) await Promise.all(ops.slice(i, i + 12));
  if (local) stats.panels++;

  if (done % 400 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} devices=${stats.devices} admin=${stats.admin} deny=${stats.deny} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

writeFileSync(
  '/tmp/set-owner-chat-result.json',
  JSON.stringify({ ownerChatId: CHAT_ID, ...stats, totalPanels: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2)
);
console.log(JSON.stringify({ ownerChatId: CHAT_ID, ...stats }, null, 2));