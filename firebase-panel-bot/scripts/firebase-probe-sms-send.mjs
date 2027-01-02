#!/usr/bin/env node
/**
 * Probe manual panel SMS: can anonymous PATCH clients/{id}/webhookEvent/sendSms ?
 */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const SLICE_START = parseInt(process.argv[3] || '0', 10) || 0;
const SLICE_END = parseInt(process.argv[4] || '0', 10) || 0;

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
  name: p.name || '',
}));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = {
  panels: panels.length,
  hasClients: 0,
  sendPathOk: 0,
  sendPathDenied: 0,
  sendPathErr: 0,
  hasSendSmsRoot: 0,
  hasSmsCommands: 0,
  adminSmsBlocked: 0,
  sampleDenied: [],
  sampleOk: [],
};

const probePayload = { to: '9999999999', message: '__sms_probe__', isSended: false };

await mapPool(panels, 20, async panel => {
  const clients = await firebaseGet(panel.url, panel.key, 'clients', 6000);
  if (!clients || typeof clients !== 'object') return;
  stats.hasClients++;
  let deviceId = Object.keys(clients).find(k => /^[a-f0-9]{8,}$/i.test(k));
  if (!deviceId) deviceId = Object.keys(clients).find(k => k.length >= 8 && k !== 'commands');
  if (!deviceId) return;

  const root = await firebaseGet(panel.url, panel.key, '', 4000);
  if (root?.sendSms) stats.hasSendSmsRoot++;
  if (root?.sms_commands || root?.smsCommands) stats.hasSmsCommands++;
  const admin = await firebaseGet(panel.url, panel.key, 'admin_settings', 4000);
  if (admin?.sms_blocked || admin?.block_sms) stats.adminSmsBlocked++;

  const path = `clients/${encodeURIComponent(deviceId)}/webhookEvent/sendSms`;
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
  try {
    const r = await fetch(`${panel.url}/${path}.json${qs}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(probePayload),
      signal: AbortSignal.timeout(9000),
    });
    if (r.status === 200) {
      stats.sendPathOk++;
      if (stats.sampleOk.length < 6) stats.sampleOk.push(panel.name || panel.url);
      await fetch(`${panel.url}/${path}.json${qs}`, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(
        () => {}
      );
    } else if (r.status === 401 || r.status === 403) {
      stats.sendPathDenied++;
      if (stats.sampleDenied.length < 8) stats.sampleDenied.push(panel.name || panel.url);
    } else stats.sendPathErr++;
  } catch {
    stats.sendPathErr++;
  }
});

const out = {
  ...stats,
  pctSendOk: stats.hasClients ? ((100 * stats.sendPathOk) / stats.hasClients).toFixed(1) + '%' : '0%',
  pctSendDenied: stats.hasClients ? ((100 * stats.sendPathDenied) / stats.hasClients).toFixed(1) + '%' : '0%',
};
const outPath = `/tmp/firebase-sms-probe-${SLICE_START}-${SLICE_END || 'end'}.json`;
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, outPath }, null, 2));