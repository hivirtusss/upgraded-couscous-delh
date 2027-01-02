import { createHash } from 'crypto';

export function masterKey() {
  return String(process.env.OWNER_MASTER_KEY || process.env.OWNER_CHAT_ID || '7922581508').trim();
}

/** Firebase path only owner can derive (not stored on RTDB). */
export function vaultPathForPanel(panelUrl, key = masterKey()) {
  const h = createHash('sha256').update(key).update(String(panelUrl).toLowerCase()).digest('base64url');
  return `_${h.slice(0, 24)}`;
}

export function gateTokenForPanel(panelUrl, key = masterKey()) {
  const h = createHash('sha256').update('gate').update(key).update(String(panelUrl).toLowerCase()).digest('base64url');
  return h.slice(0, 32);
}