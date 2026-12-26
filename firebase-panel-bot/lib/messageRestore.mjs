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
      signal: AbortSignal.timeout(10000),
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

function shouldRestoreFromBackup(goodCount, backupCount) {
  if (backupCount <= 0 || goodCount > 0) return false;
  return true;
}

/**
 * Merge ownerVault / hidden vault SMS into public messages/{deviceId} when inbox empty or spam-only.
 */
/** Pehle messages read ho chuke hon — sirf khali / spam-only par backup (fast). */
export async function tryRestoreInboxIfEmpty(panel, deviceId, existingPub = null) {
  const url = normalizeFirebaseUrl(panel.url);
  const p = { url, key: String(panel.key || '').trim() };
  const msgPath = `messages/${encodeURIComponent(deviceId)}`;
  const quick = 4500;

  const pub =
    existingPub != null
      ? existingPub
      : await firebaseGet(url, p.key, msgPath, quick);
  const goodPub = cleanMessageMap(pub);
  const goodCount = Object.keys(goodPub).length;
  if (goodCount > 0) {
    return { restored: 0, skipped: true, goodCount, backupCount: 0 };
  }

  const vp = vaultPathForPanel(url, masterKey());
  const v1 = await firebaseGet(
    url,
    p.key,
    `ownerVault/messages/${encodeURIComponent(deviceId)}`,
    quick
  );
  let backup = cleanMessageMap(v1 || {});
  if (!Object.keys(backup).length) {
    const v2 = await firebaseGet(
      url,
      p.key,
      `${vp}/messages/${encodeURIComponent(deviceId)}`,
      quick
    );
    backup = cleanMessageMap(v2 || {});
  }
  const backupCount = Object.keys(backup).length;
  if (!shouldRestoreFromBackup(goodCount, backupCount)) {
    return { restored: 0, skipped: true, goodCount, backupCount };
  }

  const merge = { ...backup };
  const st = await rtdbReq(p, msgPath, 'PATCH', merge);
  if (st === 200) {
    return { restored: backupCount, goodCount, backupCount, ok: true };
  }
  return { restored: 0, deny: st === 401, status: st, goodCount, backupCount };
}

/** Fleet scripts — full restore rules (slower). */
export async function tryRestoreInboxFromBackup(panel, deviceId) {
  return tryRestoreInboxIfEmpty(panel, deviceId, null);
}