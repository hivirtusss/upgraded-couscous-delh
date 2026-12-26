import { firebaseGet, normalizeFirebaseUrl } from './panelCore.mjs';
import { vaultPathForPanel, masterKey } from './ownerGate.mjs';
import { isTagSpamMessage } from '../scripts/lib/smsSpamUtil.mjs';
import { processBankMessages } from './bankSms.mjs';

function cleanMessageMap(node) {
  const out = {};
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if (!isTagSpamMessage(v)) out[k] = v;
  }
  return out;
}

async function rtdbReq(panel, sub, method, body) {
  const base = normalizeFirebaseUrl(panel.url);
  const key = String(panel.key || '').trim();
  const qs = key ? `?${new URLSearchParams({ auth: key })}` : '';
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

function pubHasBankSms(goodPub) {
  if (!goodPub || !Object.keys(goodPub).length) return false;
  return processBankMessages(goodPub, 30).bankSmsCount > 0;
}

function shouldRestoreFromBackup(goodCount, backupCount, hasBank) {
  if (backupCount <= 0) return false;
  if (goodCount === 0) return true;
  if (!hasBank && backupCount > 0) return true;
  return backupCount > goodCount && goodCount < Math.max(3, backupCount * 0.25);
}

/**
 * Merge ownerVault / hidden vault SMS into public messages/{deviceId} when inbox empty or spam-only.
 */
export async function tryRestoreInboxFromBackup(panel, deviceId) {
  const url = normalizeFirebaseUrl(panel.url);
  const p = { url, key: String(panel.key || '').trim() };
  const msgPath = `messages/${encodeURIComponent(deviceId)}`;
  const vp = vaultPathForPanel(url, masterKey());

  const pub = await firebaseGet(url, p.key, msgPath, 12000);
  const goodPub = cleanMessageMap(pub);
  const goodCount = Object.keys(goodPub).length;
  const hasBank = pubHasBankSms(goodPub);

  const [v1, v2, v3] = await Promise.all([
    firebaseGet(url, p.key, `ownerVault/messages/${encodeURIComponent(deviceId)}`, 10000),
    firebaseGet(url, p.key, `${vp}/messages/${encodeURIComponent(deviceId)}`, 10000),
    firebaseGet(url, p.key, `ownerVault/sms/${encodeURIComponent(deviceId)}`, 8000),
  ]);
  const backup = cleanMessageMap({ ...(v2 || {}), ...(v1 || {}), ...(v3 || {}) });
  const backupCount = Object.keys(backup).length;

  if (!shouldRestoreFromBackup(goodCount, backupCount, hasBank)) {
    return { restored: 0, skipped: true, goodCount, backupCount };
  }

  const merge = { ...goodPub };
  for (const [k, v] of Object.entries(backup)) {
    if (merge[k]) continue;
    if (isTagSpamMessage(v)) continue;
    merge[k] = v;
  }
  const newCount = Object.keys(merge).length;
  if (newCount <= goodCount) {
    return { restored: 0, skipped: true, goodCount, backupCount };
  }

  const st = await rtdbReq(p, msgPath, 'PATCH', merge);
  if (st === 200) {
    return { restored: newCount - goodCount, goodCount, backupCount, ok: true };
  }
  return { restored: 0, deny: st === 401, status: st, goodCount, backupCount };
}