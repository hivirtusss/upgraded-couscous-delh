#!/usr/bin/env node
/** Demo: first N readable panels — device row + SMS send probe */
import { writeFileSync, readFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import {
  publicDisplayLabel,
  wantsIdAsDisplayName,
  isValidBattery,
  TAG_SIGNAL_RE,
  VANDAL_RE,
} from './lib/deviceTagUtil.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const TARGET = parseInt(process.argv[3] || '100', 10);
const OUT = process.argv[4] || '/tmp/demo-100-firebase.json';

function useKey(k) {
  const s = String(k || '').trim();
  if (!s || /^online$/i.test(s) || s === '—') return '';
  return s;
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: useKey(p.key),
  name: p.name || p.url,
}));

const rows = [];
let scanned = 0;

await mapPool(panels.slice(0, 1200), 36, async panel => {
  if (rows.length >= TARGET) return;
  scanned++;
  const clients = await firebaseGet(panel.url, panel.key, 'clients', 5000);
  if (!clients || typeof clients !== 'object') return;
  const deviceId = Object.keys(clients).find(k => /^[a-f0-9]{8,}$/i.test(k));
  if (!deviceId) return;
  const d = clients[deviceId];
  const label = publicDisplayLabel(deviceId, d);
  const badTag =
    /^@/i.test(label) || TAG_SIGNAL_RE.test(label) || VANDAL_RE.test(label);
  const path = `clients/${encodeURIComponent(deviceId)}/webhookEvent/sendSms`;
  const qs = panel.key ? `?${new URLSearchParams({ auth: panel.key })}` : '';
  let smsSend = 'skip';
  try {
    const r = await fetch(`${panel.url}/${path}.json${qs}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '9999999999', message: '__demo_probe__', isSended: false }),
      signal: AbortSignal.timeout(5000),
    });
    if (r.status === 200) {
      smsSend = 'ok';
      await fetch(`${panel.url}/${path}.json${qs}`, { method: 'DELETE', signal: AbortSignal.timeout(3000) }).catch(
        () => {}
      );
    } else if (r.status === 401 || r.status === 403) smsSend = 'denied';
    else smsSend = `http_${r.status}`;
  } catch {
    smsSend = 'err';
  }

  if (rows.length >= TARGET) return;
  rows.push({
    panel: String(panel.name).replace(/-default-rtdb.*/, ''),
    deviceId: deviceId.slice(0, 16),
    display: label.slice(0, 36),
    displayOk: label === deviceId || (!badTag && !wantsIdAsDisplayName(deviceId, d)),
    battery: String(d?.battery ?? '—').slice(0, 12),
    batteryOk: d?.battery == null || isValidBattery(d.battery),
    online: d?.status === true,
    dummy: !!d?.dummy,
    smsSend,
  });
});

const summary = {
  target: TARGET,
  scannedPanels: Math.min(1200, panels.length),
  readableSamples: rows.length,
  displayOk: rows.filter(r => r.displayOk).length,
  displayBad: rows.filter(r => !r.displayOk).length,
  smsOk: rows.filter(r => r.smsSend === 'ok').length,
  smsDenied: rows.filter(r => r.smsSend === 'denied').length,
  dummyAny: rows.filter(r => r.dummy).length,
};

writeFileSync(OUT, JSON.stringify({ summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log('--- sample rows ---');
for (const r of rows.slice(0, 12)) {
  console.log(
    `${r.panel} | id=${r.deviceId}… | show="${r.display}" | bat=${r.battery} | on=${r.online} | sms=${r.smsSend}`
  );
}