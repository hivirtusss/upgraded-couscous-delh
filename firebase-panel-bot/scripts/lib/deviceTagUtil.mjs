/** Detect vandal tags in battery/name/status and validate normal device fields. */

export const VANDAL_RE =
  /OTPPANEL|RORINDIAN|TRICKVERSE|LUCKYPANEL|ALLINDIASMS|MAGICOTP|BURSTOTP|FOREX|NEBULA|slurx|doctor|Forexman|adityamethod|otpVerse|otpverse|method%/i;

export function isValidBattery(b) {
  const t = String(b ?? '').trim();
  if (!t || t === 'N/A' || t === '—') return true;
  const core = t.endsWith('%') ? t.slice(0, -1).trim() : t;
  if (!/^\d{1,3}$/.test(core)) return false;
  return Number(core) <= 100;
}

export function isTagText(s) {
  const t = String(s ?? '').trim();
  if (!t || t.length < 2) return false;
  if (t === 'N/A' || t === '—' || t === 'true' || t === 'false') return false;
  if (isValidBattery(t)) return false;
  if (/^[a-f0-9]{8,}$/i.test(t) && t.length >= 12) return false;
  if (/^\d{10,}$/.test(t)) return false;
  if (VANDAL_RE.test(t)) return true;
  if (/^@[\w]+/.test(t)) return true;
  if (/^[A-Za-z][A-Za-z0-9_]{2,40}%?$/.test(t)) return true;
  return false;
}

const NAME_KEYS = /name|model|title|label|display|alias|nickname|brand|android|device|phone|product|make/i;

export function normalizeStatus(d) {
  if (typeof d.status === 'boolean') return d.status;
  const s = String(d.status ?? '').trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'online' || s === 'on') return true;
  if (s === 'false' || s === '0' || s === 'offline' || s === 'off' || !s) return false;
  if (isTagText(d.status)) return false;
  return false;
}

export function deviceNeedsTagClean(id, d) {
  if (!d || typeof d !== 'object') return false;
  if (d.dummy === true || d.publicShield === true) return true;
  if (d.battery != null && !isValidBattery(d.battery)) return true;
  if (d.status != null && typeof d.status !== 'boolean') return true;
  for (const [k, v] of Object.entries(d)) {
    if (typeof v !== 'string') continue;
    if (isTagText(v) && v !== id) return true;
  }
  if (d.action || d.sendSms || d.sendSMS) return true;
  return false;
}

export function buildTagCleanPatch(id, d) {
  const patch = {};
  patch.status = normalizeStatus(d);
  if (d.battery == null || !isValidBattery(d.battery)) patch.battery = 'N/A';

  for (const [k, v] of Object.entries(d)) {
    if (typeof v !== 'string') continue;
    if (k === 'battery' || k === 'status') continue;
    if (!isTagText(v)) continue;
    if (v === id) continue;
    if (NAME_KEYS.test(k)) patch[k] = id;
    else patch[k] = '—';
  }
  for (const f of [
    'modelName',
    'deviceName',
    'name',
    'Model',
    'Name',
    'DeviceName',
    'model',
    'displayName',
    'customName',
  ]) {
    const v = d[f];
    if (v == null || String(v) === id) continue;
    if (isTagText(v)) patch[f] = id;
  }
  if (d.action) patch.action = null;
  if (d.sendSms) patch.sendSms = null;
  if (d.sendSMS) patch.sendSMS = null;
  if (d.webhookEvent && isTagText(d.webhookEvent)) patch.webhookEvent = null;
  if (d.dummy) patch.dummy = null;
  if (d.publicShield) patch.publicShield = null;
  if (d.offline) patch.offline = null;
  if (d.locked) patch.locked = null;
  return patch;
}

export function collectTagSamples(d, out, limit = 500) {
  if (!d || typeof d !== 'object' || out.size >= limit) return;
  for (const v of Object.values(d)) {
    if (typeof v !== 'string') continue;
    if (isTagText(v) && !isValidBattery(v)) out.add(v.slice(0, 80));
  }
}