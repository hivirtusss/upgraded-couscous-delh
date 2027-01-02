/** Download Telegram document with retries (VPS/CDN timeouts). */
export async function downloadDocumentText(ctx, document, { maxBytes = 25 * 1024 * 1024 } = {}) {
  const size = document?.file_size || 0;
  if (size > maxBytes) {
    throw new Error(`File bahut bada (${(size / 1e6).toFixed(1)} MB). Chhota .txt bhejo.`);
  }
  const link = await ctx.telegram.getFileLink(document.file_id);
  const timeoutMs = size > 3_000_000 ? 120_000 : size > 800_000 ? 90_000 : 45_000;
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(link.href, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('fetch failed');
}