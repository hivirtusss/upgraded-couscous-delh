#!/usr/bin/env node
/**
 * Owner-only lock metadata on Firebase panels + remove public SMS/hijack queues.
 * Does NOT change Firebase Rules (owner must paste rules in console — see LOCK-DEVICES-HI.md).
 */
import { createHash, randomBytes } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const OWNER = parseInt(process.env.PANEL_OWNER_TELEGRAM_ID || '7922581508', 10);
const ALLOWED_FILE = process.argv[4] || '/tmp/allowed-telegram-ids.json';

const HIJACK_PATHS = [
  'profex_incoming',
  'commands',
  'actions',
  'sendSms',
  'smsCommands',
  'commandQueue',
];

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

function loadAllowedIds() {
  const map = { [String(OWNER)]: true };
  if (!existsSync(ALLOWED_FILE)) return map;
  try {
    const data = JSON.parse(readFileSync(ALLOWED_FILE, 'utf8'));
    const arr = Array.isArray(data) ? data : data.ids || [];
    for (const x of arr) {
      const n = parseInt(x, 10);
      if (Number.isFinite(n) && n > 0) map[String(n)] = true;
    }
  } catch {}
  return map;
}

function needsNewSecret(key) {
  const k = String(key || '').trim();
  if (!k || /^online$/i.test(k) || k === '—') return true;
  if (k.length < 16) return true;
  return false;
}

function deriveSecret(url, ownerId) {
  const h = createHash('sha256');
  h.update(String(ownerId));
  h.update(normalizeFirebaseUrl(url));
  h.update(randomBytes(8));
  return h.digest('base64url').slice(0, 40);
}

function nodeLooksPoisoned(node) {
  if (!node || typeof node !== 'object') return false;
  for (const v of Object.values(node)) {
    if (!v || typeof v !== 'object') continue;
    const b = String(v.battery || '');
    if (b && b !== 'N/A' && !/^\d{1,3}%?$/.test(b.trim()) && /[A-Za-z_]/.test(b)) return true;
  }
  return false;
}

async function req(panel, subpath, method, body) {
  const base = normalizeFirebaseUrl(panel.url);
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
  const path = subpath ? `${subpath}.json` : '.json';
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
  rawKey: p.key,
}));
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));

const allowedMap = loadAllowedIds();
const lockBody = {
  locked: true,
  panel_private: true,
  owner_telegram_id: OWNER,
  allowed_telegram_ids: allowedMap,
  lock_version: 1,
  locked_at: Date.now(),
};

const stats = { panels: 0, lockOk: 0, hijackDel: 0, usersDel: 0, deny: 0, fail: 0 };
const secretsOut = [];
const panelsKeyUpdate = [];
const t0 = Date.now();
let done = 0;

await mapPool(panels, 26, async panel => {
  done++;
  let touched = false;

  const st = await req(panel, 'admin_settings', 'PATCH', lockBody);
  if (st === 200) {
    stats.lockOk++;
    touched = true;
  } else if (st === 401) stats.deny++;
  else if (st) stats.fail++;

  for (const hp of HIJACK_PATHS) {
    const node = await firebaseGet(panel.url, panel.key, hp, 6000);
    if (!node) continue;
    const del = await req(panel, hp, 'DELETE');
    if (del === 200 || del === 404) {
      stats.hijackDel++;
      touched = true;
    } else if (del === 401) stats.deny++;
  }

  const users = await firebaseGet(panel.url, panel.key, 'users', 6000);
  if (users && nodeLooksPoisoned(users)) {
    const del = await req(panel, 'users', 'DELETE');
    if (del === 200 || del === 404) {
      stats.usersDel++;
      touched = true;
    }
  }

  if (needsNewSecret(panel.rawKey)) {
    const secret = deriveSecret(panel.url, OWNER);
    secretsOut.push({ url: panel.url, name: panel.name, suggestedSecret: secret });
    panelsKeyUpdate.push({ url: panel.url, name: panel.name, key: secret });
  }

  if (touched) stats.panels++;
  if (done % 400 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} lock=${stats.lockOk} hijack=${stats.hijackDel} deny=${stats.deny} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

writeFileSync(
  '/tmp/panel-firebase-secrets.json',
  JSON.stringify({ ownerTelegramId: OWNER, panels: secretsOut }, null, 2)
);
writeFileSync('/tmp/owner-panels-locked-keys.json', JSON.stringify(panelsKeyUpdate, null, 2));
writeFileSync(
  '/tmp/apply-owner-lock-result.json',
  JSON.stringify({ ...stats, allowed: Object.keys(allowedMap), total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2)
);
console.log(JSON.stringify(stats, null, 2));