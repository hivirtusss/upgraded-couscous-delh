/** Limit parallel work — connection / memory safe */

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function mapPool(items, concurrency, worker) {
  let idx = 0;
  const n = Math.max(1, Math.min(concurrency, 96));
  const runners = Array.from({ length: n }, async () => {
    while (idx < items.length) {
      const i = idx++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

/** Worker per item — itemMs ke baad skip (hang nahi). */
export async function mapPoolWithTimeout(items, concurrency, worker, itemMs = 40_000, hooks = {}) {
  let idx = 0;
  let timedOut = 0;
  const n = Math.max(1, Math.min(concurrency, 96));
  const runners = Array.from({ length: n }, async () => {
    while (idx < items.length) {
      const i = idx++;
      const item = items[i];
      let rc = 'ok';
      try {
        await Promise.race([
          worker(item, i),
          sleep(itemMs).then(() => {
            throw new Error('timeout');
          }),
        ]);
      } catch (e) {
        if (e?.message === 'timeout') {
          timedOut++;
          rc = 'timeout';
        }
      } finally {
        try {
          await hooks.onSettled?.(item, i, rc);
        } catch (_) {}
      }
    }
  });
  await Promise.all(runners);
  return { timedOut };
}