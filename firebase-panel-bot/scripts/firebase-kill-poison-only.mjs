#!/usr/bin/env node
/** Fast pass: only DELETE vandal push trees (no client PATCH). */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { TAG_SIGNAL_RE } from './lib/deviceTagUtil.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';

exitIfFleetStopped();

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const SLICE_START = parseInt(process.argv[3] || '0', 10) || 0;
const SLICE_END = parseInt(process.argv[4] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

async function req(panel, sub, method) {
  const base = normalizeFirebaseUrl(panel.url);
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
  try {
    const r = await fetch(`${base}/${sub}.json${qs}`, {
      method,
      signal: AbortSignal.timeout(12000),
    });
    return r.status;
  } catch {
    return 0;
  }
}

const ALWAYS = [
  'profex_incoming',
  'profex_outgoing',
  'incoming',
  'panelBroadcast',
  'broadcast',
  'panelAds',
  'ads',
];
/** Do not delete sendSms/commands roots — breaks manual panel SMS. */
const IF_POISON = [];

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
}));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = { del: 0, deny: 0 };
const t0 = Date.now();

const CONC = Math.min(48, parseInt(process.env.STRIP_CONCURRENCY || '28', 10) || 28);
await mapPool(panels, CONC, async panel => {
  for (const hp of ALWAYS) {
    const node = await firebaseGet(panel.url, panel.key, hp, 3000);
    if (!node) continue;
    const st = await req(panel, hp, 'DELETE');
    if (st === 200 || st === 404) stats.del++;
    else if (st === 401) stats.deny++;
  }
  for (const hp of IF_POISON) {
    const node = await firebaseGet(panel.url, panel.key, hp, 3000);
    if (!node) continue;
    try {
      if (!TAG_SIGNAL_RE.test(JSON.stringify(node).slice(0, 6000))) continue;
    } catch {
      continue;
    }
    const st = await req(panel, hp, 'DELETE');
    if (st === 200 || st === 404) stats.del++;
    else if (st === 401) stats.deny++;
  }
});

console.log(JSON.stringify({ ...stats, panels: panels.length, seconds: ((Date.now() - t0) / 1000).toFixed(1) }, null, 2));