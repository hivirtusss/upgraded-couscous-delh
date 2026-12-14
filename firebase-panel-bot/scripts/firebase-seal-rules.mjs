#!/usr/bin/env node
/**
 * Deploy RTDB rules that block dummy/lock/@ tags on clients (needs legacy database secret).
 * panels.json entries: { url, databaseSecret } OR env DATABASE_SECRETS_JSON='{"https://...": "secret"}'
 */
import { readFileSync, writeFileSync } from 'fs';
import { normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import { exitIfFleetStopped } from './lib/fleetGuard.mjs';

exitIfFleetStopped();

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const ONLY = process.argv[3] || '';
const RULES = JSON.parse(
  readFileSync(new URL('./firebase-rtdb-rules-block-vandal.json', import.meta.url), 'utf8')
);

const extraSecrets = process.env.DATABASE_SECRETS_JSON
  ? JSON.parse(process.env.DATABASE_SECRETS_JSON)
  : {};

function dbSecret(panel) {
  const fromEnv = extraSecrets[panel.url] || extraSecrets[normalizeFirebaseUrl(panel.url)];
  if (fromEnv) return String(fromEnv).trim();
  const k = String(panel.databaseSecret || panel.dbSecret || '').trim();
  if (k.length >= 20 && !k.startsWith('AIza')) return k;
  const key = String(panel.key || '').trim();
  if (key.length >= 20 && !/^online$/i.test(key) && !key.startsWith('AIza')) return key;
  return '';
}

async function putRules(panel, secret) {
  const base = normalizeFirebaseUrl(panel.url);
  for (const path of ['.settings/rules', '.settings/rules.json']) {
    try {
      const r = await fetch(`${base}/${path}.json?auth=${encodeURIComponent(secret)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(RULES),
        signal: AbortSignal.timeout(25000),
      });
      if (r.status === 200) return { ok: true, path };
      if (r.status !== 404) return { ok: false, path, status: r.status, body: await r.text().catch(() => '') };
    } catch (e) {
      return { ok: false, path, error: String(e) };
    }
  }
  return { ok: false, status: 'no_path' };
}

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  key: p.key,
  name: p.name || '',
  databaseSecret: p.databaseSecret,
}));
if (ONLY) panels = panels.filter(p => p.url.includes(ONLY) || (p.name && p.name.includes(ONLY)));

const withSecret = panels.filter(p => dbSecret(p));
const stats = { tried: withSecret.length, sealed: 0, fail: 0 };

await mapPool(withSecret, 4, async panel => {
  const sec = dbSecret(panel);
  const res = await putRules(panel, sec);
  if (res.ok) stats.sealed++;
  else stats.fail++;
});

writeFileSync('/tmp/firebase-seal-rules.json', JSON.stringify({ ...stats, totalPanels: panels.length }, null, 2));
console.log(
  JSON.stringify(
    {
      ...stats,
      totalPanels: panels.length,
      hint:
        withSecret.length === 0
          ? 'No database secrets in list. Firebase Console → Realtime Database → Rules → paste scripts/firebase-rtdb-rules-block-vandal.json'
          : undefined,
    },
    null,
    2
  )
);