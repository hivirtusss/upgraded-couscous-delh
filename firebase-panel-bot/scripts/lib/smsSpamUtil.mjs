import { TAG_SIGNAL_RE } from './deviceTagUtil.mjs';

export function extractSmsText(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  return String(
    raw.message ||
      raw.body ||
      raw.text ||
      raw.msg ||
      raw.content ||
      raw.sms ||
      raw.smsBody ||
      raw.messageBody ||
      ''
  ).trim();
}

/** Vandal / promo / hijack SMS — not real bank OTP inbox. */
export function isTagSpamMessage(raw) {
  if (!raw) return false;
  if (typeof raw === 'string') {
    const t = raw.trim();
    return t.length > 0 && messageBlobIsSpam(t, '');
  }
  const text = extractSmsText(raw);
  const sender = String(raw.sender || raw.from || raw.address || '');
  return messageBlobIsSpam(text, sender + ' ' + JSON.stringify(raw).slice(0, 1200));
}

function messageBlobIsSpam(text, extra) {
  const blob = `${text} ${extra}`;
  if (!blob.trim()) return false;
  if (TAG_SIGNAL_RE.test(blob)) return true;
  if (/MADARCHOD|PRODOX|broadcastId|send_sms|sendSMS/i.test(blob)) return true;
  if (/^@[\w]{3,}/m.test(text)) return true;
  if (/Traffic Notice:.*Echallan/i.test(text)) return true;
  return false;
}