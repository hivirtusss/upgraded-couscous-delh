import { Markup } from 'telegraf';
import { statusLabel, pinLabel, dayLabel } from './searchWizard.mjs';

export function bankWizardMessage(w, step) {
  const lines = [
    '🏦 *Bank connections*',
    `📂 Saari loaded Firebase · *${w.panelsCount || '?'}* FB`,
    '',
  ];
  if (w.status) lines.push(`✓ Status: ${statusLabel(w.status)}`);
  if (w.days !== null && w.days !== undefined) lines.push(`✓ Days: ${dayLabel(w.days)}`);
  if (w.pin) lines.push(`✓ PIN: ${pinLabel(w.pin)}`);
  lines.push('');
  if (step === 1) lines.push('*Step 1/4* — Online ya Offline devices?');
  else if (step === 2) lines.push('*Step 2/4* — Kitne purane SMS scan karne hain?');
  else if (step === 3) lines.push('*Step 3/4* — UPI PIN filter:');
  else lines.push('*Step 4/4* — Sab set — Start dabao:');
  return lines.join('\n');
}

export function optsFromBankWizard(w) {
  return {
    online: w.status === 'online',
    offline: w.status === 'offline',
    bothStatus: w.status === 'both',
    days: w.days ?? 7,
    pinBoth: w.pin === 'both',
    pinOnly: w.pin === 'with',
    noPinOnly: w.pin === 'without',
  };
}

export function defaultBankConnectOpts() {
  return {
    online: true,
    offline: false,
    bothStatus: false,
    days: 30,
    pinBoth: true,
    pinOnly: false,
    noPinOnly: false,
  };
}

export function bankStatusKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('🟢 Online', 'bw|st|online'),
      Markup.button.callback('⚫ Offline', 'bw|st|offline'),
    ],
    [Markup.button.callback('🔄 Both', 'bw|st|both')],
  ]);
}

export function bankDaysKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('1 Day', 'bw|day|1'),
      Markup.button.callback('3 Days', 'bw|day|3'),
      Markup.button.callback('7 Days', 'bw|day|7'),
    ],
    [
      Markup.button.callback('15 Days', 'bw|day|15'),
      Markup.button.callback('30 Days', 'bw|day|30'),
      Markup.button.callback('All Time', 'bw|day|0'),
    ],
  ]);
}

export function bankPinKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('✅ With PIN', 'bw|pin|with'),
      Markup.button.callback('❌ Without PIN', 'bw|pin|without'),
    ],
    [Markup.button.callback('🔄 Both (mix)', 'bw|pin|both')],
  ]);
}

export function bankStartKeyboard() {
  return Markup.inlineKeyboard([[Markup.button.callback('▶ START SEARCH', 'bw|go|start')]]);
}

export async function editBankWizardStep(ctx, w, step, keyboardFn) {
  const text = bankWizardMessage(w, step);
  const extra = keyboardFn();
  try {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...extra });
  } catch {
    const m = await ctx.reply(text, { parse_mode: 'Markdown', ...extra });
    w.wizardMsgId = m.message_id;
  }
}