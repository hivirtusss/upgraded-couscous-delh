/** Detect vandal tags in battery/name/status and validate normal device fields. */

export const VANDAL_RE =
  /OTPPANEL|RORINDIAN|ROR_INDIAA|NEOXOTP|NeoXOtpBot|TRICKVERSE|LUCKYPANEL|ALLINDIASMS|ALLINDIAN|INDIANSMS|INDIAN.?SMS|SMSBOT|SMS.BOT|VERNEX|vernex|ARYAN|aryan|ZENTHI|zenthihxker|zenith|HXKER|hxker|MAGICOTP|BURSTOTP|FOREX|NEBULA|slurx|doctor|Forexman|NebulaX|adityamethod|otpVerse|otpverse|otpdoctor|method%|PRODOX|MADARCHOD|PANELHUB|OTPHUB|KINGPANEL|DARKPANEL|VIRTUS|PROFEX|TGTTOKEN|tgtoken|LIQDY|RATINDIAN|OTPVERSE|BURST|LUCKY|MAGIC|TRICK|PROMO|SPAM|PANEL.?SHUB|HUBPANEL|Forexmanzw|NebulaXVerse|LoserNagi|varyan|No_one_for/i;

/** Any substring match inside a device JSON blob. */
export const TAG_SIGNAL_RE =
  /OTPPANELSHUB|OTPPANEL|RORINDIANRAT|RORINDIAN|ROR_INDIAA|NEOXOTP|NeoXOtpBot|TRICKVERSE|LUCKYPANEL|ALLINDIASMS|ALLINDIAN|INDIANSMS|INDIAN.?SMS|SMSBOT|VERNEX|ARYAN|ZENTHI|zenthihxker|zenith|HXKER|MAGICOTP|BURSTOTP|Forexman|NebulaX|Forexmanzw|NebulaXVerse|slurx|otpVerse|otpdoctor|adityamethod|PRODOX|VIRTUS|PROFEX|TGTTOKEN|LIQDY|PANELHUB|KINGPANEL|DARKPANEL|^@[\w]+|\bvernex\b|\baryan\b|\bzenthihxker\b|\bhxker\b/i;

/** Promo / vandal username (not device hex id, not phone number). */
export function looksLikePromoUsername(text, deviceId = '') {
  const t = String(text ?? '').trim();
  if (!t || t.length < 3) return false;
  if (deviceId && t === deviceId) return false;
  if (/^[a-f0-9]{10,}$/i.test(t)) return false;
  if (/^\d{10,}$/.test(t)) return false;
  if (isValidBattery(t)) return false;
  if (VANDAL_RE.test(t) || TAG_SIGNAL_RE.test(t)) return true;
  if (/^@[\w]+/i.test(t)) return true;
  if (/^[A-Za-z][A-Za-z0-9_]{4,36}$/.test(t) && !/^(online|offline|true|false)$/i.test(t)) return true;
  return false;
}

const POISON_OBJ_KEYS = new Set(['action', 'command', 'commands']);

export function batteryCore(b) {
  const t = String(b ?? '').trim();
  const core = t.endsWith('%') ? t.slice(0, -1).trim() : t;
  return /^\d{1,3}$/.test(core) ? Number(core) : null;
}

export function isValidBattery(b) {
  const t = String(b ?? '').trim();
  if (!t || t === 'N/A' || t === '—') return true;
  const n = batteryCore(t);
  return n != null && n <= 100;
}

/** Panel UI shows 0% for poisoned rows (fake zero with promo name). */
export function isPoisonZeroBattery(d) {
  const n = batteryCore(d?.battery);
  return n === 0;
}

export const DISPLAY_FIELDS = [
  'modelName',
  'modelname',
  'ModelName',
  'deviceName',
  'devicename',
  'DeviceName',
  'name',
  'Name',
  'displayName',
  'label',
  'deviceLabel',
  'title',
  'phoneModel',
  'device_model',
  'deviceModel',
  'customName',
  'model',
];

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

export function publicDisplayLabel(id, d) {
  for (const f of DISPLAY_FIELDS) {
    const v = d?.[f];
    if (v == null || !String(v).trim()) continue;
    return String(v).trim();
  }
  return id;
}

/** Panel list shows Firebase device id only — any custom/promo label is stripped. */
export function wantsIdAsDisplayName(id, d) {
  const label = publicDisplayLabel(id, d);
  if (!label || label === id) return false;
  if (/^[a-f0-9]{10,}$/i.test(label)) return false;
  const pref = id.slice(0, Math.min(8, id.length));
  if (pref.length >= 6 && label.startsWith(pref)) return false;
  return true;
}

export function deviceNeedsTagClean(id, d) {
  if (!d || typeof d !== 'object') return false;
  if (d.dummy === true || d.publicShield === true) return true;
  if (wantsIdAsDisplayName(id, d)) return true;
  if (d.battery != null && !isValidBattery(d.battery)) return true;
  if (d.status != null && typeof d.status !== 'boolean') return true;
  for (const [k, v] of Object.entries(d)) {
    if (typeof v !== 'string') continue;
    if (isTagText(v) && v !== id) return true;
  }
  if (d.action && typeof d.action === 'object' && deviceJsonHasTag(d.action)) return true;
  return false;
}

export function buildTagCleanPatch(id, d) {
  const patch = {};
  patch.status = normalizeStatus(d);
  if (d.battery == null || !isValidBattery(d.battery)) patch.battery = 'N/A';
  if (isPoisonZeroBattery(d) && wantsIdAsDisplayName(id, d)) patch.battery = 'N/A';

  if (wantsIdAsDisplayName(id, d)) {
    for (const f of DISPLAY_FIELDS) {
      const v = d[f];
      if (v == null) continue;
      if (String(v).trim() !== id) patch[f] = id;
    }
  }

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
  if (d.action && typeof d.action === 'object' && deviceJsonHasTag(d.action)) patch.action = null;
  /** Never wipe sendSms/webhookEvent trees — required for manual panel SMS. */
  if (d.dummy) patch.dummy = null;
  if (d.publicShield) patch.publicShield = null;
  if (d.offline) patch.offline = null;
  if (d.locked) patch.locked = null;
  for (const f of [
    'clientId',
    'client_id',
    'deviceId',
    'device_id',
    'androidId',
    'android_id',
  ]) {
    const v = d[f];
    if (v != null && String(v).trim() !== id) patch[f] = id;
  }
  if (d.__pinned) patch.__pinned = null;
  return patch;
}

export function deviceJsonHasTag(d) {
  if (!d || typeof d !== 'object') return false;
  try {
    const s = JSON.stringify(d);
    if (TAG_SIGNAL_RE.test(s) || VANDAL_RE.test(s)) return true;
    return false;
  } catch {
    return false;
  }
}

export function buildDeepStripPatch(id, d) {
  const patch = {};
  if (!d || typeof d !== 'object') return patch;

  for (const [k, v] of Object.entries(d)) {
    if (POISON_OBJ_KEYS.has(k) && v != null && typeof v === 'object' && deviceJsonHasTag(v)) {
      patch[k] = null;
      continue;
    }
    if (typeof v !== 'string') continue;
    const t = v.trim();
    if (!t || t === id) continue;
    if (!TAG_SIGNAL_RE.test(t) && !isTagText(t)) continue;
    if (k === 'battery') {
      patch.battery = isValidBattery(v) ? v : 'N/A';
      continue;
    }
    if (k === 'status') {
      patch.status = normalizeStatus(d);
      continue;
    }
    if (/phone|mob|number|mobile|msisdn|tel|sim/i.test(k)) patch[k] = null;
    else if (/name|model|label|title|display|brand|manufacturer|device|android|board|carrier|network|operator/i.test(k)) {
      patch[k] = id;
    } else patch[k] = null;
  }

  if (wantsIdAsDisplayName(id, d) || deviceJsonHasTag(d)) {
    for (const f of DISPLAY_FIELDS) {
      const v = d[f];
      if (v != null && String(v).trim() !== id) patch[f] = id;
    }
  } else {
    for (const f of DISPLAY_FIELDS) {
      const v = d[f];
      if (v == null) continue;
      const s = String(v).trim();
      if (s === id) continue;
      if (isTagText(s) || TAG_SIGNAL_RE.test(s) || VANDAL_RE.test(s)) patch[f] = id;
    }
  }

  if (d.battery != null && !isValidBattery(d.battery)) patch.battery = 'N/A';
  if (typeof d.status !== 'boolean') patch.status = normalizeStatus(d);
  if (d.dummy) patch.dummy = null;
  if (d.publicShield) patch.publicShield = null;
  if (d.locked) patch.locked = null;
  if (d.accessLock) patch.accessLock = null;

  const idFields = [
    'clientId',
    'client_id',
    'deviceId',
    'device_id',
    'androidId',
    'android_id',
  ];
  for (const f of idFields) {
    const v = d[f];
    if (v == null) continue;
    if (String(v).trim() !== id) patch[f] = id;
  }
  if (d.__pinned) patch.__pinned = null;

  return patch;
}

export function collectTagSamples(d, out, limit = 500) {
  if (!d || typeof d !== 'object' || out.size >= limit) return;
  for (const v of Object.values(d)) {
    if (typeof v !== 'string') continue;
    if (isTagText(v) && !isValidBattery(v)) out.add(v.slice(0, 80));
  }
}