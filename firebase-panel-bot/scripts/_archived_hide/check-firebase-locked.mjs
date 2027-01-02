#!/usr/bin/env node
/**
 * Verify lock state across panels (sample or full list).
 * Usage: node check-firebase-locked.mjs [panels.json] [maxPanels=0=all]
 */
import { writeFileSync } from 'fs';
import { readFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const MAX = parseInt(process.argv[3] || '0', 10);
const OWNER = String(process.env.OWNER_CHAT_ID || '7922581508');

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
  name: p.name || '',
}));
if (MAX > 0) panels = panels.slice(0, MAX);

const stats = {
  scannedPanels: 0,
  unreadablePanels: 0,
  anonWriteOpen: 0,
  hasPublicSms: 0,
  devicesTotal: 0,
  devicesLockedOk: 0,
  devicesOnlinePublic: 0,
  devicesMissingOwnerChat: 0,
  hasOwnerVault: 0,
  adminLocked: 0,
  badSamples: [],
};

function deviceOk(id, d) {
  if (!d || typeof d !== 'object') return false;
  const off = d.status === false || d.status === 'false';
  const dummy = d.dummy === true || d.publicShield === true;
  const bat = String(d.battery ?? '').trim();
  const batOk = !bat || bat === 'N/A' || bat === '—';
  const own = String(d.owner_chat_id || d.accessLock?.owner_chat_id || '') === OWNER;
  return off && (dummy || batOk) && own;
}

await mapPool(panels, 12, async panel => {
  stats.scannedPanels++;
  const probe = `__probe_${Math.random().toString(36).slice(2, 9)}`;
  try {
    const wr = await fetch(`${panel.url}/clients/${probe}.json`, {
      method: 'PUT',
      body: '"x"',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(7000),
    });
    if (wr.status === 200) stats.anonWriteOpen++;
    await fetch(`${panel.url}/clients/${probe}.json`, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(() => {});
  } catch {}

  const admin = await firebaseGet(panel.url, panel.key, 'admin_settings', 5000);
  if (admin?.locked === true && String(admin.owner_chat_id || admin.owner_telegram_id) === OWNER) stats.adminLocked++;

  for (const p of ['sms', 'messages', 'sendSms', 'profex_incoming']) {
    const n = await firebaseGet(panel.url, panel.key, p, 4000);
    if (n && Object.keys(n).length) {
      stats.hasPublicSms++;
      break;
    }
  }

  const vault = await firebaseGet(panel.url, panel.key, 'ownerVault', 4000);
  if (vault && Object.keys(vault).length) stats.hasOwnerVault++;

  const clients = await firebaseGet(panel.url, panel.key, 'clients', 10000);
  if (!clients) {
    stats.unreadablePanels++;
    return;
  }
  for (const [id, d] of Object.entries(clients)) {
    stats.devicesTotal++;
    if (d?.status === true || d?.status === 'true') stats.devicesOnlinePublic++;
    if (String(d?.owner_chat_id || '') !== OWNER) stats.devicesMissingOwnerChat++;
    if (deviceOk(id, d)) stats.devicesLockedOk++;
    else if (stats.badSamples.length < 20) {
      stats.badSamples.push({
        panel: panel.name || panel.url,
        id: id.slice(0, 12),
        status: d?.status,
        battery: d?.battery,
        dummy: d?.dummy,
        owner_chat_id: d?.owner_chat_id,
      });
    }
  }
});

const pct = stats.devicesTotal
  ? ((100 * stats.devicesLockedOk) / stats.devicesTotal).toFixed(1)
  : '0';
const report = {
  ownerChatId: OWNER,
  ...stats,
  lockedDevicePercent: `${pct}%`,
  note:
    '100% = public clients offline/dummy + owner chat. anonWriteOpen>0 means Rules not locked yet (Console secret required).',
};
writeFileSync('/tmp/firebase-lock-check.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));