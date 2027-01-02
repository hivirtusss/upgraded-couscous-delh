#!/usr/bin/env node
/**
 * Aggressive pass: remove every @-tag and promo label on all clients;
 * unlock device rows; keep real battery % as-is.
 */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import {
  isTagText,
  isValidBattery,
  VANDAL_RE,
  wantsIdAsDisplayName,
  buildDeepStripPatch,
  deviceJsonHasTag,
  batteryCore,
  publicDisplayLabel,
  TAG_SIGNAL_RE,
  DISPLAY_FIELDS,
  looksLikePromoUsername,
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

function needsStrip(id, d) {
  if (!d || typeof d !== 'object') return false;
  if (d.dummy || d.publicShield || d.locked || d.accessLock) return true;
  if (deviceJsonHasTag(d)) return true;
  const lab = publicDisplayLabel(id, d);
  if (looksLikePromoUsername(lab, id) || TAG_SIGNAL_RE.test(lab) || VANDAL_RE.test(lab)) return true;
  if (wantsIdAsDisplayName(id, d)) return true;
  for (const f of DISPLAY_FIELDS) {
    const v = d[f];
    if (v != null && String(v).trim() !== id) return true;
  }
  if (d.battery != null && (looksLikePromoUsername(d.battery, id) || !isValidBattery(d.battery))) return true;
  if (batteryCore(d.battery) === 0 && wantsIdAsDisplayName(id, d)) return true;
  if (typeof d.status === 'string') return true;
  return false;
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

const CONC = Math.min(64, Math.max(16, parseInt(process.env.STRIP_CONCURRENCY || '48', 10) || 48));

await mapPool(panels, CONC, async panel => {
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
  for (const hp of HIJACK_ALWAYS) {
    const node = await firebaseGet(panel.url, panel.key, hp, 5000);
    if (!node) continue;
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
  for (const col of ['clients', 'devices']) {
    const data = col === 'clients' ? clients : await firebaseGet(panel.url, panel.key, col, 10000);
    if (!data || typeof data !== 'object') continue;
    for (const [id, d] of Object.entries(data)) {
      if (!d || typeof d !== 'object' || id.length < 4) continue;
      const lab = publicDisplayLabel(id, d);
      if (/^@/i.test(lab) || TAG_SIGNAL_RE.test(lab)) stats.atTags++;
      if (!needsStrip(id, d)) continue;
      const patch = buildDeepStripPatch(id, d);
      if (!Object.keys(patch).length) continue;
      ops.push(
        req(panel, `${col}/${encodeURIComponent(id)}`, 'PATCH', patch).then(st => {
          if (st === 200) {
            stats.devices++;
            local++;
          } else if (st === 401) stats.deny++;
          else if (st) stats.fail++;
        })
      );
    }
  }
  for (let i = 0; i < ops.length; i += 24) await Promise.all(ops.slice(i, i + 24));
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