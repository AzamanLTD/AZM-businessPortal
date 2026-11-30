// e2e/real/setup.js
// Every request a page makes goes to the real backend, and is written down
// with its answer, so a test can say what was asked and how it was answered.

// What jsdom does not have and the charts and lists ask for.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
if (typeof globalThis.IntersectionObserver === 'undefined') {
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
}
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
}
if (typeof window !== 'undefined') window.scrollTo = () => {};
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const raw = globalThis.fetch;
globalThis.__rawFetch = (input, init = {}) => {
  // The page environment's AbortSignal is not the one Node's fetch accepts;
  // the portal's own timeout is not under test here.
  const { signal, ...rest } = init;
  return raw(input, rest);
};

const ledger = { requests: [], inflight: 0, lastChange: Date.now() };
globalThis.__ledger = ledger;

async function recorded(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();
  let sent;
  try { sent = typeof init.body === 'string' ? JSON.parse(init.body) : undefined; } catch { sent = init.body; }
  const entry = { method, path: url.replace(/^https?:\/\/[^/]+/, ''), sent, status: null, answer: null, headers: init.headers };
  ledger.requests.push(entry);
  ledger.inflight += 1;
  ledger.lastChange = Date.now();
  try {
    const res = await globalThis.__rawFetch(url, init);
    entry.status = res.status;
    entry.answer = await res.clone().json().catch(() => null);
    return res;
  } catch (err) {
    entry.status = 'ERR';
    entry.error = err?.message;
    throw err;
  } finally {
    ledger.inflight -= 1;
    ledger.lastChange = Date.now();
  }
}

globalThis.fetch = recorded;
if (typeof window !== 'undefined') window.fetch = recorded;
