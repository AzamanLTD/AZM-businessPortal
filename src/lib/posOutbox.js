// src/lib/posOutbox.js
// The till's offline queue: sales rung up while the device was offline, kept
// on this device until they can be sent.
//
// Each queue belongs to one business AND one person (the key names both), so a
// sale queued by one cashier is never sent under another person's session or
// for another business signed in on the same device.
//
// A queued sale the server refuses three times is not dropped in silence: it
// moves to the person's list of sales that were NOT recorded, with the
// server's words, and stays there (on this device) until the cashier has seen
// it. Its receipt is void. A request that got no answer at all is not a
// refusal (the sale may have gone through; its idempotency key makes a retry
// safe), so it stays queued and is not counted.
//
// The queue is changed one sale at a time, each change reading the stored
// queue afresh and writing it back at once (localStorage is synchronous, so
// nothing runs in between): a sale queued while a sync is sending is never
// overwritten by the sync's older copy of the queue. Syncs of one queue run
// one after another, so no sale is sent twice by this tab.
//
// Sales queued before this change sit under the old key `az_pos_outbox`, tied
// to no business and no person. They are never sent (which business and which
// person they were for cannot be proven); legacySales() reads what is known of
// them so the till can show them to the cashier, who dismisses each.

import { isUnknownOutcome } from './posCheckout';

export const MAX_REFUSALS = 3;

const scope = (bizId, userId) => `${bizId || 'none'}:${userId ?? 'none'}`;
export const outboxKey = (bizId, userId) => `az_pos_outbox:${scope(bizId, userId)}`;
export const notRecordedKey = (bizId, userId) => `az_pos_not_recorded:${scope(bizId, userId)}`;
/** The till's one queue before each queue had a business and a person. */
export const LEGACY_OUTBOX_KEY = 'az_pos_outbox';

function readList(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function writeList(key, items) {
  try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* storage refused: nothing more can be done here */ }
}
/** Reads the stored list, changes it and writes it back, with nothing in between. */
function updateList(key, change) {
  writeList(key, change(readList(key)));
}

// The sync running for each queue, so the next one waits for it.
const running = new Map();

/** The outbox of one business and person. */
export function posOutbox(bizId, userId) {
  const queueKey = outboxKey(bizId, userId);
  const voidKey = notRecordedKey(bizId, userId);
  const find = (id) => readList(queueKey).find((s) => s.id === id) || null;
  const replace = (id, change) => updateList(queueKey, (box) => box.map((s) => (s.id === id ? change(s) : s)));
  const remove = (id) => updateList(queueKey, (box) => box.filter((s) => s.id !== id));

  async function syncOnce(send) {
    // Which sales to send: the ones queued now. Each is read again before it
    // is sent and changed alone after, so the rest of the queue (sales added
    // meanwhile) is left as it is.
    const ids = readList(queueKey).filter((s) => s.type === 'CREATE_ORDER').map((s) => s.id);
    const voided = [];
    let synced = 0;
    let kept = 0;
    for (const id of ids) {
      const sale = find(id);
      if (!sale) continue; // no longer queued
      try {
        await send(sale.payload);
      } catch (err) {
        if (!find(id)) continue;
        if (isUnknownOutcome(err)) {
          replace(id, (s) => ({ ...s, status: 'PENDING' }));
          kept += 1;
          continue;
        }
        const lastReason = err?.message || null;
        const refusals = (find(id).refusals || 0) + 1;
        if (refusals < MAX_REFUSALS) {
          replace(id, (s) => ({ ...s, status: 'REFUSED', refusals, lastReason }));
          kept += 1;
        } else {
          const gone = { ...find(id), status: 'NOT_RECORDED', refusals, lastReason, voidedAt: Date.now() };
          remove(id);
          updateList(voidKey, (list) => [...list, gone]);
          voided.push(gone);
        }
        continue;
      }
      remove(id);
      synced += 1;
    }
    return { synced, kept, voided };
  }

  return {
    queued: () => readList(queueKey),
    notRecorded: () => readList(voidKey),
    /** Queues a sale. `receipt` is what the cashier was shown: { items, total, currency }. */
    enqueue(action, receipt) {
      const sale = { ...action, receipt: receipt || null, id: crypto.randomUUID(), ts: Date.now(), status: 'PENDING', refusals: 0 };
      updateList(queueKey, (box) => [...box, sale]);
    },
    /** The cashier has seen that this sale was not recorded. */
    acknowledge(id) {
      updateList(voidKey, (list) => list.filter((s) => s.id !== id));
    },
    /**
     * Sends every queued sale with `send(payload)`, after any sync of this
     * queue that is still running. Returns
     * { synced, kept, voided: [sales that are now not recorded] }.
     */
    sync(send) {
      const before = running.get(queueKey) || Promise.resolve();
      const mine = before.catch(() => {}).then(() => syncOnce(send));
      running.set(queueKey, mine);
      const done = () => { if (running.get(queueKey) === mine) running.delete(queueKey); };
      mine.then(done, done);
      return mine;
    },
  };
}

const amount = (value) => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const legacyId = (sale, index) => (sale?.id != null ? String(sale.id) : `legacy-${index}`);

/**
 * The sales queued under the old key, as known: when, which items (by product
 * id: the old queue kept no names or prices), how they were paid and what was
 * handed over. Never sent.
 */
export function legacySales() {
  return readList(LEGACY_OUTBOX_KEY)
    .map((sale, index) => ({ sale, index }))
    .filter(({ sale }) => sale && typeof sale === 'object' && sale.type === 'CREATE_ORDER')
    .map(({ sale, index }) => {
      const payload = sale.payload && typeof sale.payload === 'object' ? sale.payload : {};
      return {
        id: legacyId(sale, index),
        ts: Number.isFinite(sale.ts) ? sale.ts : null,
        items: (Array.isArray(payload.items) ? payload.items : []).map((line) => ({
          productId: line?.productId ?? null,
          qty: amount(line?.quantity ?? line?.qty),
        })),
        paymentMethod: typeof payload.paymentMethod === 'string' ? payload.paymentMethod : null,
        cashGiven: amount(payload.cashGiven),
        azmAmount: amount(payload.azmAmount),
      };
    });
}

/** The cashier has seen an old sale: it leaves the device (the old key goes when no sale is left). */
export function dismissLegacySale(id) {
  const left = readList(LEGACY_OUTBOX_KEY).filter((sale, index) => legacyId(sale, index) !== id);
  if (left.some((sale) => sale && sale.type === 'CREATE_ORDER')) writeList(LEGACY_OUTBOX_KEY, left);
  else {
    try { localStorage.removeItem(LEGACY_OUTBOX_KEY); } catch { /* storage refused */ }
  }
}
