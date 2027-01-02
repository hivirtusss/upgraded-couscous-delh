/** Ek saath kitne users scan/fetch chala sakte (default 10). */
const MAX = parseInt(process.env.BOT_MAX_CONCURRENT_USERS || '10', 10);
const active = new Map();

export function maxConcurrentUsers() {
  return Math.max(1, Math.min(Number.isFinite(MAX) ? MAX : 10, 32));
}

export function activeJobCount() {
  return active.size;
}

export function tryStartJob(userId, kind) {
  const uid = Number(userId);
  if (!uid) return { ok: false, reason: 'invalid' };
  if (active.has(uid)) return { ok: false, reason: 'self_busy' };
  const cap = maxConcurrentUsers();
  if (active.size >= cap) {
    return { ok: false, reason: 'full', cap, busy: active.size };
  }
  active.set(uid, kind);
  return { ok: true, cap };
}

export function endJob(userId) {
  active.delete(Number(userId));
}

export function getJobKind(userId) {
  return active.get(Number(userId)) || null;
}

export function busyUsersLabel() {
  return `${active.size}/${maxConcurrentUsers()}`;
}