#!/usr/bin/env node
/**
 * Firebase device lock (NO Telegram bot):
 * 1) Rotate panel license to owner-only key (Virtus-style panels).
 * 2) Strip public SMS/hijack queues.
 * 3) Mark each client/device with accessLock metadata.
 * 4) If databaseSecret provided → deploy RTDB rules (auth required).
 *
 * Input panels: [{ url, name?, databaseSecret?, ownerDeviceId?, ownerPhone? }]
 * Or legacy /tmp/owner-panels.json (secret in "key" only if NOT Online/API key).
 */
import { randomBytes } from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const OWNER_ID = String(process.env.PANEL_OWNER_TELEGRAM_ID || '7922581508');
const ALLOWED = (process.env.PANEL_ALLOWED_IDS || OWNER_ID).split(/[,\s]+/).filter(Boolean);

const HIJACK = ['profex_incoming', 'commands', 'actions', 'sendSms', 'smsCommands', 'commandQueue'];

const RULES = {
  rules: {
    '.read': 'auth != null',
    '.write': 'auth != null',
    profex_incoming: { '.read': false, '.write': false },
    commands: { '.read': false, '.write': false },
    actions: { '.read': false, '.write': false },
    sendSms: { '.read': false, '.write': false },
    smsCommands: { '.read': false, '.write': false },
    commandQueue: { '.read': false, '.write': false },
  },
};

function useDbSecret(raw) {
  const k = String(raw || '').trim();
  if (!k || /^online$/i.test(k) || k === '—') return '';
  if (k.startsWith('AIza')) return '';
  if (k.length < 20) return '';
  return k;
}

function newLicenseKey() {
  const a = randomBytes(4).toString('hex').toUpperCase();
  const b = randomBytes(2).toString('hex').toUpperCase();
  const c = randomBytes(2).toString('hex').toUpperCase();
  const d = randomBytes(2).toString('hex').toUpperCase();
  return `KEY-${a}-${b}-${c}-${d}`;
}

async function req(panel, subpath, method, body, secret) {
  const base = normalizeFirebaseUrl(panel.url);
  const auth = secret || panel.databaseSecret || '';
  const qs = auth ? `?${new URLSearchParams({ auth })}` : '';
  const path = subpath ? `${subpath}.json` : '.json';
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

function loadPanels() {
  const raw = JSON.parse(readFileSync(INPUT, 'utf8'));
  return raw.map(p => ({
    url: normalizeFirebaseUrl(p.url),
    name: p.name || '',
    databaseSecret: useDbSecret(p.databaseSecret || p.key),
    ownerDeviceId: p.ownerDeviceId || '',
    ownerPhone: p.ownerPhone || '',
  }));
}

let panels = loadPanels();
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));

const stats = {
  panels: 0,
  licenseRotated: 0,
  devicesTagged: 0,
  hijackDel: 0,
  rulesOk: 0,
  rulesFail: 0,
  deny: 0,
};
const keysOut = [];
const t0 = Date.now();
let done = 0;

await mapPool(panels, 22, async panel => {
  done++;
  const licenseKey = newLicenseKey();
  const ts = Date.now();
  const virtus = await firebaseGet(panel.url, panel.databaseSecret, 'virtus_config', 6000);
  const deviceId =
    panel.ownerDeviceId ||
    virtus?.device_id ||
    (panel.ownerPhone ? `num-${panel.ownerPhone.replace(/\D/g, '')}` : `owner-${OWNER_ID}`);

  const licenseBody = {
    [licenseKey]: {
      meta: {
        active: true,
        license_key: licenseKey,
        max_devices: 9999,
        owner_telegram_id: OWNER_ID,
        private: true,
        ts,
      },
    },
  };

  const adminBody = {
    locked: true,
    panel_private: true,
    owner_telegram_id: parseInt(OWNER_ID, 10),
    allowed_telegram_ids: Object.fromEntries(ALLOWED.map(id => [id, true])),
    license_key: licenseKey,
    lock_version: 2,
    locked_at: ts,
  };

  const cfg = {
    [licenseKey]: {
      device_id: deviceId,
      firebase_key: licenseKey,
      firebase_url: panel.url,
      monitoring: false,
      owner_telegram_id: OWNER_ID,
      ts,
    },
  };

  let touched = false;
  if ((await req(panel, 'license_keys', 'PUT', licenseBody)) === 200) {
    stats.licenseRotated++;
    touched = true;
  }
  await req(panel, 'config', 'PATCH', cfg);
  await req(panel, 'virtus_config', 'PUT', {
    device_id: deviceId,
    firebase_key: licenseKey,
    firebase_url: panel.url,
    monitoring: false,
    owner_telegram_id: OWNER_ID,
    ts,
  });

  if ((await req(panel, 'admin_settings', 'PATCH', adminBody)) === 200) touched = true;

  for (const hp of HIJACK) {
    const node = await firebaseGet(panel.url, panel.databaseSecret, hp, 5000);
    if (!node) continue;
    const st = await req(panel, hp, 'DELETE');
    if (st === 200 || st === 404) {
      stats.hijackDel++;
      touched = true;
    } else if (st === 401) stats.deny++;
  }

  const lockMeta = { owner: OWNER_ID, private: true, locked: true, v: 2, at: ts };
  for (const col of ['clients', 'devices']) {
    const data = await firebaseGet(panel.url, panel.databaseSecret, col, 12000);
    if (!data) continue;
    const tasks = [];
    for (const id of Object.keys(data)) {
      tasks.push(
        req(panel, `${col}/${encodeURIComponent(id)}/accessLock`, 'PUT', lockMeta).then(st => {
          if (st === 200) stats.devicesTagged++;
        })
      );
    }
    for (let i = 0; i < tasks.length; i += 12) await Promise.all(tasks.slice(i, i + 12));
  }

  if (panel.databaseSecret) {
    const st = await req(panel, '.settings/rules', 'PUT', RULES, panel.databaseSecret);
    if (st === 200) stats.rulesOk++;
    else {
      stats.rulesFail++;
      if (st === 401) stats.deny++;
    }
  }

  if (touched) stats.panels++;
  keysOut.push({ url: panel.url, name: panel.name, licenseKey, deviceId, hasDbSecret: !!panel.databaseSecret });

  if (done % 350 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} lic=${stats.licenseRotated} devTag=${stats.devicesTagged} rules=${stats.rulesOk} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

writeFileSync('/tmp/firebase-device-lock-keys.json', JSON.stringify(keysOut, null, 2));
writeFileSync(
  '/tmp/firebase-device-lock-result.json',
  JSON.stringify({ ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) }, null, 2)
);
console.log(JSON.stringify(stats, null, 2));