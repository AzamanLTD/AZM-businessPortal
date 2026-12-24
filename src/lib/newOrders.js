// src/lib/newOrders.js
// Which new orders somebody on this device has already looked at.
//
// The server says which orders are new (nobody has started them). This keeps,
// for each board and each business, the ones a person here has answered with
// "Got it". New and not answered is what rings. Because it is worked out from
// the server's list and not from a live message, an order placed while the
// connection was down, or while the device was off, still rings when the board
// is next read, and one already answered never rings again after a reload.

export const REMEMBERED = 500;
/** On a device that has never shown this board, older orders are old news. */
export const FRESH_FOR = 10 * 60_000;
const PREFIX = 'az.newOrders';

export const seenKey = (board, businessId) => `${PREFIX}.${board}.${businessId}`;

const store = () => { try { return window.localStorage; } catch { return null; } };
const kept = new Map();       // key -> record, so a private window still remembers for this visit
const listeners = new Set();

function parse(text) {
  try {
    const value = JSON.parse(text);
    if (value && Array.isArray(value.ids)) {
      return { ids: value.ids.filter((id) => typeof id === 'string'), since: Number.isFinite(value.since) ? value.since : null };
    }
  } catch { /* not ours */ }
  return null;
}

/** { ids, since } or null when this device has never shown the board. */
export function readSeen(key) {
  if (kept.has(key)) return kept.get(key);
  let record = null;
  try { record = parse(store()?.getItem(key)); } catch { /* blocked */ }
  kept.set(key, record);
  return record;
}

function save(key, record) {
  kept.set(key, record);
  try { store()?.setItem(key, JSON.stringify(record)); } catch { /* full or private: kept for this visit */ }
  listeners.forEach((tell) => tell());
}

const timeOf = (row) => { const t = Date.parse(row.at); return Number.isNaN(t) ? null : t; };

/**
 * The first look on this device: what has waited a while was dealt with
 * elsewhere, and what came in the last ten minutes still rings. `more` says the
 * list was cut short, so anything older than its oldest row is old news too.
 */
export function firstLook(rows, { now = Date.now(), more = false } = {}) {
  const times = rows.map(timeOf).filter((t) => t !== null);
  return {
    ids: rows.filter((row) => { const t = timeOf(row); return t !== null && now - t > FRESH_FOR; }).map((row) => row.id),
    since: more && times.length ? Math.min(...times) : null,
  };
}

export function unseenOf(rows, record) {
  if (!record) return [];
  const ids = new Set(record.ids);
  return rows.filter((row) => {
    if (ids.has(row.id)) return false;
    const t = timeOf(row);
    return record.since === null || t === null || t >= record.since;
  });
}

/** Adds `ids`; what is still on the board is kept longest when the list grows too long. */
export function withSeen(record, ids, onBoard = []) {
  const all = new Set([...(record?.ids || []), ...ids]);
  const present = onBoard.filter((id) => all.has(id));
  const still = new Set(present);
  return {
    ids: [...[...all].filter((id) => !still.has(id)), ...present].slice(-REMEMBERED),
    since: record?.since ?? null,
  };
}

export function beginBoard(key, rows, options) {
  if (!readSeen(key)) save(key, firstLook(rows, options));
}
export function markSeen(key, ids, onBoard) {
  if (ids.length) save(key, withSeen(readSeen(key), ids, onBoard));
}

function onStorage(event) {
  if (event.key !== null && !event.key.startsWith(`${PREFIX}.`)) return;
  if (event.key === null) kept.clear(); else kept.set(event.key, parse(event.newValue));
  listeners.forEach((tell) => tell());
}
/** "Got it" in one tab quiets the others. */
export function subscribeSeen(tell) {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(tell);
  return () => { listeners.delete(tell); if (listeners.size === 0) window.removeEventListener('storage', onStorage); };
}

/** For tests only: forget what was read, as a reload does. */
export function forgetSeen() { kept.clear(); }

// ── What each board calls new ───────────────────────────────────────────────

/** A ticket the kitchen has not started. One waiting for a waiter or on hold is not in the kitchen yet. */
export const newTickets = (tickets) => tickets.filter((t) => t.status === 'NEW').map((t) => ({
  id: t.id, at: t.sentAt,
  label: `Ticket ${t.ticketNumber ?? '—'}, ${t.tableNumber || 'bar or counter'}${t.isRush ? ', rush' : ''}`,
}));

const orderName = (o) => o.orderRef || `#${String(o.id).slice(0, 8)}`;
const HOW = { DELIVERY: ', delivery', PICKUP: ', pickup' };
/**
 * An order the store has not started: a pickup or delivery order nobody has
 * accepted, or any other order that is paid and not handed over. An order still
 * waiting for its payment is not work yet, unless it is paid at the store.
 */
export function newStoreOrders(shopOrders, paidOrders) {
  const rows = new Map();
  for (const o of shopOrders) if (!o.stage && (o.payment === 'PAID' || o.payment === 'AT_STORE')) rows.set(o.id, o);
  for (const o of paidOrders) if (o.status === 'PAID' && !o.shopStage && !rows.has(o.id)) rows.set(o.id, o);
  for (const o of shopOrders) if (o.stage) rows.delete(o.id);
  return [...rows.values()].map((o) => ({ id: o.id, at: o.createdAt, label: `${orderName(o)}${HOW[o.fulfilment] || ''}` }));
}
