#!/usr/bin/env node
/**
 * Aggressive pass: remove every @-tag and promo label on all clients;
 * unlock device rows; keep real battery % as-is.
 */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import {
  DISPLAY_FIELDS,
  isTagText,
  isValidBattery,
  VANDAL_RE,
  TAG_SIGNAL_RE,
  wantsIdAsDisplayName,
} from './lib/deviceTagUtil.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';

exitIfFleetStopped();

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const arg3 = process.argv[3] || '';
const ONLY = arg3 && !/^\d+$/.test(arg3) ? arg3 : '';
const SLICE_START = ONLY ? 0 : parseInt(arg3 || '0', 10) || 0;
const SLICE_END = ONLY ? 0 : parseInt(process.argv[4] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

function stringLooksLikeTag(s) {
  const t = String(s ?? '').trim();
  if (!t) return false;
  if (VANDAL_RE.test(t)) return true;
  if (/^@[\w]+$/i.test(t)) return true;
  return isTagText(t);
}

function buildStripPatch(id, d) {
  const patch = {};
  let hit = false;

  for (const f of DISPLAY_FIELDS) {
    const v = d[f];
    if (v == null) continue;
    const s = String(v).trim();
    if (s !== id) {
      patch[f] = id;
      hit = true;
    }
  }

  for (const [k, v] of Object.entries(d)) {
    if (typeof v !== 'string') continue;
    if (!stringLooksLikeTag(v)) continue;
    if (v === id) continue;
    if (/name|model|label|title|display/i.test(k)) patch[k] = id;
    else patch[k] = null;
    hit = true;
  }

  if (d.dummy) {
    patch.dummy = null;
    hit = true;
  }
  if (d.publicShield) {
    patch.publicShield = null;
    hit = true;
  }
  if (d.locked) {
    patch.locked = null;
    hit = true;
  }
  if (d.accessLock) {
    patch.accessLock = null;
    hit = true;
  }
  if (d.offline === true && d.status === true) {
    patch.offline = null;
    hit = true;
  }

  if (wantsIdAsDisplayName(id, d)) hit = true;
  if (!hit) return null;

  if (d.battery != null && !isValidBattery(d.battery)) patch.battery = 'N/A';
  if (typeof d.status !== 'boolean') patch.status = !!d.status;

  return patch;
}

async function req(panel, sub, method, body) {
  const base = normalizeFirebaseUrl(panel.url);
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
  try {
    const r = await fetch(`${base}/${sub}.json${qs}`, {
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
if (ONLY) {
  panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));
} else if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = { panels: 0, devices: 0, profexDel: 0, deny: 0, fail: 0, atTags: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 10, async panel => {
  done++;
  let local = 0;

  const HIJACK_ALWAYS = [
    'profex_incoming',
    'profex_outgoing',
    'incoming',
    'panelBroadcast',
    'broadcast',
    'panelAds',
    'ads',
  ];
  for (const hp of [...HIJACK_ALWAYS, 'commands', 'actions', 'sendSms', 'smsCommands', 'commandQueue']) {
    const node = await firebaseGet(panel.url, panel.key, hp, 5000);
    if (!node) continue;
    if (!HIJACK_ALWAYS.includes(hp)) {
      try {
        const s = JSON.stringify(node).slice(0, 8000);
        if (!TAG_SIGNAL_RE.test(s)) continue;
      } catch {
        continue;
      }
    }
    const st = await req(panel, hp, 'DELETE');
    if (st === 200 || st === 404) stats.profexDel++;
    else if (st === 401) stats.deny++;
  }

  await req(panel, 'admin_settings', 'PATCH', {
    locked: false,
    dummy_only: false,
    public_decoy: false,
    gate_v: null,
    only_owner_view: false,
    accessLock: false,
  });

  const clients = await firebaseGet(panel.url, panel.key, 'clients', 14000);
  if (!clients || typeof clients !== 'object') return;

  const ops = [];
  for (const [id, d] of Object.entries(clients)) {
    if (!d || typeof d !== 'object') continue;
    for (const v of Object.values(d)) {
      if (typeof v === 'string' && /^@[\w]+/i.test(v.trim())) stats.atTags++;
    }
    const patch = buildStripPatch(id, d);
    if (!patch || !Object.keys(patch).length) continue;
    ops.push(
      req(panel, `clients/${encodeURIComponent(id)}`, 'PATCH', patch).then(st => {
        if (st === 200) {
          stats.devices++;
          local++;
        } else if (st === 401) stats.deny++;
        else if (st) stats.fail++;
      })
    );
  }
  for (let i = 0; i < ops.length; i += 8) await Promise.all(ops.slice(i, i + 8));
  if (local) stats.panels++;

  if (done % 350 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} dev=${stats.devices} profexDel=${stats.profexDel} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

const out = { ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) };
writeFileSync(`/tmp/firebase-strip-tags-${SLICE_START}-${SLICE_END || 'end'}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));