#!/usr/bin/env node
/**
 * Online devices · peak balance ₹80K–₹1Cr · credit > debit (4 / 5 / 7 day windows).
 * Usage: node scripts/credit-heavy-export.mjs [panels.json] [out.txt]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  runBankConnectionsScan,
  connectionsToExportRows,
} from '../lib/bankConnections.mjs';
import { buildExportText } from '../lib/searchRunner.mjs';
import { extractTxnAmount, devicePeakAmount } from '../lib/bankSms.mjs';

const CREDIT_WORDS =
  /\b(credit|credited|credits|receive|received|recd|deposited|deposit|amt\s*credited|money\s+received|sent\s+to\s+you|transfer\s+from)\b/i;
const DEBIT_WORDS =
  /\b(debit|debited|debits|send|sent|paid|withdrawn|deducted|transfer\s+to|spent)\b/i;

const INPUT = process.argv[2] || '/opt/panel-search-bot/.bot-data/users/7922581508.json';
const OUT =
  process.argv[3] ||
  `/tmp/credit-heavy-online-80k-1cr-${new Date().toISOString().slice(0, 10)}.txt`;

const MIN_BAL = parseInt(process.env.CREDIT_SCAN_MIN || '80000', 10);
const MAX_BAL = parseInt(process.env.CREDIT_SCAN_MAX || '10000000', 10);
const MAX_MINUTES = parseInt(process.env.CREDIT_SCAN_MAX_MIN || '150', 10);

function txnDirection(text) {
  const t = String(text || '');
  const low = t.toLowerCase();
  if (/\bdebited\b/.test(low) && /\bcredited to\b/.test(low)) return 'debit';
  if (/\bdebited\b/.test(low) && /\bvia upi\b/.test(low)) return 'debit';
  if (/\bwithdrawn\b|\bdeducted\b|\bdebited\(|\bdebited to\b/i.test(t)) return 'debit';
  if (
    /\bcredited to your\b|\bhas been credited\b|\bcredited\([a-z]+\)/i.test(t) ||
    /\bdeposit(?:ed)?\b/i.test(low)
  ) {
    return 'credit';
  }
  if (CREDIT_WORDS.test(t) && !DEBIT_WORDS.test(t)) return 'credit';
  if (DEBIT_WORDS.test(t)) return 'debit';
  return 'unknown';
}

function windowStats(bankSms, days) {
  const cutoff = Date.now() - days * 86400000;
  let creditAmt = 0;
  let debitAmt = 0;
  let creditN = 0;
  let debitN = 0;
  for (const m of bankSms || []) {
    const ts = m.ts || 0;
    if (ts && ts < cutoff) continue;
    const dir = txnDirection(m.text);
    const amt = Math.max(m.txnAmount || 0, extractTxnAmount(m.text));
    if (dir === 'credit' && amt > 0) {
      creditAmt += amt;
      creditN++;
    } else if (dir === 'debit' && amt > 0) {
      debitAmt += amt;
      debitN++;
    }
  }
  const creditHeavy =
    creditAmt > debitAmt && (creditN >= debitN || creditAmt >= debitAmt * 1.25);
  return { creditAmt, debitAmt, creditN, debitN, creditHeavy };
}

function peakInRange(row) {
  const peak = row.peakAmount || devicePeakAmount(row) || row.maxBalance || 0;
  return peak >= MIN_BAL && peak <= MAX_BAL;
}

function passesCreditFilter(conn) {
  const sms = conn.bankSms || [];
  const w4 = windowStats(sms, 4);
  const w5 = windowStats(sms, 5);
  const w7 = windowStats(sms, 7);
  const ok = w4.creditHeavy || w5.creditHeavy || w7.creditHeavy;
  return { ok, w4, w5, w7 };
}

const panels = JSON.parse(readFileSync(INPUT, 'utf8'));
console.log(`Panels: ${panels.length} · balance ${MIN_BAL}–${MAX_BAL} · max ${MAX_MINUTES}m`);

const scanOpts = {
  online: true,
  offline: false,
  bothStatus: false,
  pinBoth: true,
  days: 7,
};

let lastLog = 0;
const scan = await runBankConnectionsScan(
  panels,
  p => {
    const now = Date.now();
    if (now - lastLog < 8000) return;
    lastLog = now;
    console.log(
      `… ${p.panelsDone}/${p.panelsTotal} panels · online ${p.onlineTotal} · hits ${p.connections}`
    );
  },
  {
    maxMinutes: MAX_MINUTES,
    scanOpts,
    panelParallel: panels.length > 12000 ? 16 : 22,
  }
);

const matched = [];
for (const c of scan.connections || []) {
  if (!c.status) continue;
  const peak = c.balance || 0;
  if (peak < MIN_BAL || peak > MAX_BAL) continue;
  const { ok, w4, w5, w7 } = passesCreditFilter(c);
  if (!ok) continue;
  matched.push({
    ...c,
    creditMeta: { w4, w5, w7 },
  });
}

matched.sort((a, b) => b.balance - a.balance);

const rows = connectionsToExportRows(matched).map((r, i) => {
  const meta = matched[i]?.creditMeta;
  if (meta) {
    const tag = (w, label) =>
      `${label}: Cr ₹${w.creditAmt.toLocaleString('en-IN')} (${w.creditN}) · Dr ₹${w.debitAmt.toLocaleString('en-IN')} (${w.debitN})`;
    r._creditSummary = [tag(meta.w4, '4d'), tag(meta.w5, '5d'), tag(meta.w7, '7d')].join(' | ');
  }
  return r;
});

const opts = {
  keywords: ['avl/bal', 'bank'],
  bankOnly: true,
  avlBal: true,
  pinBoth: true,
  online: true,
  offline: false,
  bothStatus: false,
  days: 7,
};

const tier = { label: `CREDIT-HEAVY ONLINE ₹80K–₹1Cr` };
const elapsedMs = Math.round((scan.stats?.elapsed || 0) * 1000);
let body = buildExportText(
  rows,
  opts,
  tier,
  scan.stats?.panelsTotal || panels.length,
  scan.stats?.panelsWithBank || 0,
  elapsedMs,
  scan.stats?.panelsProcessed ?? scan.stats?.panelsTotal ?? panels.length
);

const summaryLines = matched.map((c, i) => {
  const m = c.creditMeta;
  const fmt = w =>
    `4d Cr/Dr ${w.creditAmt.toFixed(0)}/${w.debitAmt.toFixed(0)} (${w.creditN}/${w.debitN})`;
  return `#${i + 1} ${c.deviceId} | peak ₹${c.balance.toLocaleString('en-IN')} | ${fmt(m.w7)}`;
});

const header = [
  'CREDIT-HEAVY FILTER (online · peak ₹80,000 – ₹1,00,00,000)',
  'Rule: last 4 OR 5 OR 7 days — credit amount > debit amount & credits dominate',
  `Matched devices: ${matched.length}`,
  '',
  ...summaryLines,
  '',
  '='.repeat(60),
  '',
].join('\n');

const full = header + body;
writeFileSync(OUT, full, 'utf8');
console.log(`Wrote ${OUT} (${matched.length} devices, ${(full.length / 1024).toFixed(1)} KB)`);