#!/usr/bin/env node
/** Probe anonymous PUT on clients/* — counts open-write panels. */
import { readFileSync, writeFileSync } from 'fs';
import { normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';

const INPUT = process.argv[2] || '/tmp/owner-panels.json';
const MAX = parseInt(process.argv[3] || '0', 10) || 0;

let panels = JSON.parse(readFileSync(INPUT, 'utf8')).map(p => ({
  url: normalizeFirebaseUrl(p.url),
  name: p.name || '',
}));
if (MAX > 0) panels = panels.slice(0, MAX);

const stats = { total: panels.length, anonWriteOpen: 0, readDenied: 0, err: 0, samples: [] };
const t0 = Date.now();

await mapPool(panels, 24, async panel => {
  const probe = `__probe_${Math.random().toString(36).slice(2, 10)}`;
  try {
    const wr = await fetch(`${panel.url}/clients/${probe}.json`, {
      method: 'PUT',
      body: '"x"',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (wr.status === 200) {
      stats.anonWriteOpen++;
      if (stats.samples.length < 8) stats.samples.push(panel.name || panel.url);
      await fetch(`${panel.url}/clients/${probe}.json`, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(
        () => {}
      );
    } else if (wr.status === 401 || wr.status === 403) stats.readDenied++;
    else stats.err++;
  } catch {
    stats.err++;
  }
});

const out = {
  ...stats,
  pctOpen: stats.total ? ((100 * stats.anonWriteOpen) / stats.total).toFixed(1) + '%' : '0%',
  seconds: ((Date.now() - t0) / 1000).toFixed(0),
};
writeFileSync('/tmp/firebase-anon-write-count.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));