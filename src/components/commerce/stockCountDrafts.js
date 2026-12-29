// Only numeric edits are kept, in the current tab. A snapshot of the shelf
// and the saved line is required for recovery. No operation is queued.
const prefix = 'retail-count-draft:';
const lifetime = 30 * 60 * 1000;
const observed = new WeakSet();

export function lineKey(business, member, count, item) {
  if (!business || !member || !count || !item.id || !item.productId) return null;
  return prefix + JSON.stringify([business, member, count, item.id, item.productId]);
}

export function forget(key, expected) {
  if (!key) return;
  try {
    if (expected === undefined || sessionStorage.getItem(key) === expected) sessionStorage.removeItem(key);
  } catch { /* A private window still permits editing in memory. */ }
}

// clearDesk removes the count queries at sign-out, even if the editor itself
// is no longer mounted. Do not retain a second copy beyond that boundary.
export function watchCountCache(cache) {
  if (observed.has(cache)) return;
  observed.add(cache);
  cache.subscribe(({ type, query }) => {
    if (type !== 'removed') return;
    const [domain, feed, business, member] = query.queryKey;
    if (domain !== 'retail' || feed !== 'stock-counts' || !business || !member) return;
    const scope = prefix + JSON.stringify([business, member]).slice(0, -1) + ',';
    try {
      for (const key of Object.keys(sessionStorage)) if (key.startsWith(scope)) forget(key);
    } catch { /* Storage disabled. */ }
  });
}

export function remember(key, value, stock, prior) {
  if (!key || !/^\d{0,10}$/.test(value)) {
    forget(key);
    return null;
  }
  const entry = JSON.stringify({ value, stock, prior, expiry: Date.now() + lifetime });
  try { sessionStorage.setItem(key, entry); return entry; }
  catch { return null; }
}

export function recover(key, stock, prior) {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const now = Date.now();
    if (data?.stock === stock && data.prior === prior && Number.isFinite(data.expiry)
      && data.expiry > now && data.expiry <= now + lifetime
      && typeof data.value === 'string' && /^\d{0,10}$/.test(data.value)) {
      return { raw, value: data.value };
    }
  } catch { /* Corrupt, expired or inaccessible drafts are never submitted. */ }
  forget(key);
  return null;
}
