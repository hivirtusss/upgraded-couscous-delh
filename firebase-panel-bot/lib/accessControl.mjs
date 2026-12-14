import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { isBotOwner, ownerTelegramId, userPanelsFile } from './userPanels.mjs';

const AUTH_FILE = 'authorized-users.json';

function maxAuthorizedUsers() {
  const n = parseInt(process.env.BOT_MAX_AUTHORIZED || '10', 10);
  return Math.max(1, Math.min(Number.isFinite(n) ? n : 10, 50));
}

function parseEnvIds() {
  const raw = process.env.BOT_AUTHORIZED_IDS || '';
  return raw
    .split(/[,\s]+/)
    .map(s => parseInt(s.trim(), 10))
    .filter(n => Number.isFinite(n) && n > 0);
}

function authPath(dataDir) {
  return join(dataDir, AUTH_FILE);
}

export function loadAuthorizedIds(dataDir) {
  const set = new Set(parseEnvIds());
  const owner = ownerTelegramId();
  if (owner) set.add(owner);

  const file = authPath(dataDir);
  if (existsSync(file)) {
    try {
      const arr = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(arr)) {
        for (const x of arr) {
          const n = parseInt(x, 10);
          if (Number.isFinite(n) && n > 0) set.add(n);
        }
      }
    } catch {
    }
  }
  return set;
}

function saveAuthorizedIds(dataDir, set) {
  const owner = ownerTelegramId();
  const list = [...set].filter(id => id !== owner).sort((a, b) => a - b);
  writeFileSync(authPath(dataDir), JSON.stringify(list, null, 2));
}

export function canUseBot(dataDir, telegramUserId) {
  if (!telegramUserId) return false;
  if (isBotOwner(telegramUserId)) return true;
  return loadAuthorizedIds(dataDir).has(telegramUserId);
}

export function grantAccess(dataDir, telegramUserId) {
  if (isBotOwner(telegramUserId)) return { ok: true, already: true };
  const set = loadAuthorizedIds(dataDir);
  if (set.has(telegramUserId)) return { ok: true, already: true };
  const owner = ownerTelegramId();
  const guestCount = [...set].filter(id => id !== owner).length;
  const cap = maxAuthorizedUsers();
  if (guestCount >= cap) {
    return { ok: false, error: `Max ${cap} authorized users (owner ko /unauth se jagah khali karo).` };
  }
  set.add(telegramUserId);
  saveAuthorizedIds(dataDir, set);
  const panelFile = userPanelsFile(dataDir, telegramUserId);
  if (!existsSync(panelFile)) {
    const usersDir = join(dataDir, 'users');
    if (!existsSync(usersDir)) mkdirSync(usersDir, { recursive: true });
    writeFileSync(panelFile, '[]');
  }
  return { ok: true, already: false };
}

export function revokeAccess(dataDir, telegramUserId) {
  if (isBotOwner(telegramUserId)) {
    return { ok: false, error: 'Owner ko unauth nahi kar sakte.' };
  }
  const set = loadAuthorizedIds(dataDir);
  if (!set.has(telegramUserId)) return { ok: false, error: 'Pehle se authorized nahi.' };
  set.delete(telegramUserId);
  saveAuthorizedIds(dataDir, set);
  return { ok: true };
}

export function listAuthorized(dataDir) {
  const owner = ownerTelegramId();
  const all = loadAuthorizedIds(dataDir);
  const guests = [...all].filter(id => id !== owner);
  return { owner, guests };
}

export function isPublicCommand(text) {
  const cmd = String(text || '').trim().split(/\s+/)[0]?.toLowerCase() || '';
  return cmd === '/start' || cmd === '/myid';
}

export function isOwnerAuthCommand(text) {
  const cmd = String(text || '').trim().split(/\s+/)[0]?.toLowerCase() || '';
  return cmd === '/auth' || cmd === '/unauth' || cmd === '/authlist' || cmd === '/authhelp';
}