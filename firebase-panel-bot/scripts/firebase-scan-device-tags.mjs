#!/usr/bin/env node
/** Count panels/devices with battery/name tags across all Firebase lists. */
import { readFileSync, writeFileSync } from 'fs';
import { firebaseGet, normalizeFirebaseUrl } from '../lib/panelCore.mjs';
import { mapPool } from '../lib/pool.mjs';
import {
  isValidBattery,
  isTagText,
  deviceNeedsTagClean,
  collectTagSamples,
} from './lib/deviceTagUtil.mjs';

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
}));
if (SLICE_START || SLICE_END) {
  panels = panels.slice(SLICE_START, SLICE_END > SLICE_START ? SLICE_END : undefined);
}

const stats = {
  panelsTotal: panels.length,
  panelsWithTags: 0,
  panelsUnreadable: 0,
  devicesTotal: 0,
  devicesTagged: 0,
  badBattery: 0,
  dummyFlag: 0,
  stringStatus: 0,
};
const tagStrings = new Set();
const samples = [];

const t0 = Date.now();
let done = 0;

await mapPool(panels, 32, async panel => {
  done++;
  let panelHit = false;
  let readAny = false;
  for (const col of ['clients', 'devices']) {
    const c = await firebaseGet(panel.url, panel.key, col, 10000);
    if (!c || typeof c !== 'object') continue;
    readAny = true;
    for (const [id, d] of Object.entries(c)) {
      stats.devicesTotal++;
      if (d?.dummy === true) stats.dummyFlag++;
      if (d.battery != null && !isValidBattery(d.battery)) {
        stats.badBattery++;
        collectTagSamples(d, tagStrings);
      }
      if (typeof d.status === 'string' && d.status && !/^false|true$/i.test(String(d.status).trim())) {
        stats.stringStatus++;
      }
      if (deviceNeedsTagClean(id, d)) {
        stats.devicesTagged++;
        panelHit = true;
        if (samples.length < 25) {
          samples.push({
            panel: panel.url,
            id,
            battery: d.battery,
            status: d.status,
            name: d.modelName || d.deviceName || d.name,
          });
        }
        collectTagSamples(d, tagStrings);
      }
    }
  }
  if (!readAny) stats.panelsUnreadable++;
  else if (panelHit) stats.panelsWithTags++;

  if (done % 500 === 0 || done === panels.length) {
    console.log(
      `prog ${done}/${panels.length} panelsTagged=${stats.panelsWithTags} devTagged=${stats.devicesTagged} ${((Date.now() - t0) / 1000).toFixed(0)}s`
    );
  }
});

const result = {
  ...stats,
  uniqueTagSamples: [...tagStrings].sort().slice(0, 200),
  samples,
  seconds: ((Date.now() - t0) / 1000).toFixed(0),
};
const outPath = `/tmp/scan-device-tags-${SLICE_START}-${SLICE_END || 'end'}.json`;
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...stats, uniqueTags: tagStrings.size, outPath }, null, 2));