import { existsSync, readFileSync } from 'fs';

const STOP = '/tmp/FIREBASE_FLEET_STOP';

/** Exit before mass Firebase writes when user/agent requested a full stop. */
export function exitIfFleetStopped() {
  if (!existsSync(STOP)) return;
  if (process.argv.includes('--force')) return;
  const note = readFileSync(STOP, 'utf8').trim().split('\n')[0];
  console.log(JSON.stringify({ stopped: true, reason: note || 'FIREBASE_FLEET_STOP' }));
  process.exit(0);
}