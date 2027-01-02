#!/usr/bin/env node
/** Full 7386 deep clean — every tag string + hijack objects; battery % preserved. */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import {
  buildDeepStripPatch,
  deviceJsonHasTag,
  wantsIdAsDisplayName,
  isValidBattery,
  TAG_SIGNAL_RE,
} from './lib/deviceTagUtil.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';

exitIfFleetStopped();

function rootNodePoison(node) {
  if (!node || typeof node !== 'object') return false;
  try {
    const s = JSON.stringify(node).slice(0, 8000);
    return TAG_SIGNAL_RE.test(s);
  } catch {
    return false;
  }
}

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const SLICE_START = parseInt(process.argv[4] || '0', 10) || 0;
const SLICE_END = parseInt(process.argv[5] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

async function req(panel, sub, method, body) {
  const base = normalizeFirebaseUrl(panel.url);
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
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

function needsClean(id, d) {
  if (!d || typeof d !== 'object') return false;
  if (deviceJsonHasTag(d)) return true;
  if (wantsIdAsDisplayName(id, d)) return true;
  if (d.dummy || d.publicShield || d.locked) return true;
  if (d.battery != null && !isValidBattery(d.battery)) return true;
  if (typeof d.status === 'string') return true;
  return false;
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
}));
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || ONLY.includes(p.url));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

/** Always drop vandal cache; leave root command queues unless poisoned. */
/** Always drop vandal push caches (external bots repopulate these). */
const HIJACK_ALWAYS = [
  'profex_incoming',
  'profex_outgoing',
  'incoming',
  'panelBroadcast',
  'broadcast',
  'panelAds',
  'ads',
];
/** Keep SMS command queues — only drop profex spam trees above. */
const HIJACK_IF_POISON = [];

const stats = { panels: 0, devices: 0, profexDel: 0, deny: 0, fail: 0, unreadable: 0 };
const t0 = Date.now();
let done = 0;

await mapPool(panels, 8, async panel => {
  done++;
  let local = 0;

  for (const hp of HIJACK_ALWAYS) {
    const node = await firebaseGet(panel.url, panel.key, hp, 4000);
    if (!node) continue;
    const st = await req(panel, hp, 'DELETE');
    if (st === 200 || st === 404) stats.profexDel++;
    else if (st === 401) stats.deny++;
  }
  for (const hp of HIJACK_IF_POISON) {
    const node = await firebaseGet(panel.url, panel.key, hp, 4000);
    if (!node || !rootNodePoison(node)) continue;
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

  const clients = await firebaseGet(panel.url, panel.key, 'clients', 16000);
  if (!clients || typeof clients !== 'object') {
    stats.unreadable++;
    return;
  }

  const ops = [];
  for (const [id, d] of Object.entries(clients)) {
    if (!needsClean(id, d)) continue;
    const patch = buildDeepStripPatch(id, d);
    const keys = Object.keys(patch);
    if (!keys.length) continue;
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

  for (const col of ['devices']) {
    const devs = await firebaseGet(panel.url, panel.key, col, 8000);
    if (!devs) continue;
    for (const [id, d] of Object.entries(devs)) {
      if (!needsClean(id, d)) continue;
      const patch = buildDeepStripPatch(id, d);
      if (!Object.keys(patch).length) continue;
      ops.push(
        req(panel, `${col}/${encodeURIComponent(id)}`, 'PATCH', patch).then(st => {
          if (st === 200) stats.devices++;
        })
      );
    }
  }

  for (let i = 0; i < ops.length; i += 6) await Promise.all(ops.slice(i, i + 6));
  if (local) stats.panels++;

  if (done % 300 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} dev=${stats.devices} deny=${stats.deny} profexDel=${stats.profexDel} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

const out = { ...stats, total: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(0) };
writeFileSync(`/tmp/firebase-deep-clean-${SLICE_START}-${SLICE_END || 'end'}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));