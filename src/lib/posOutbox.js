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

import { isUnknownOutcome } from './posCheckout';

export const MAX_REFUSALS = 3;

const scope = (bizId, userId) => `${bizId || 'none'}:${userId ?? 'none'}`;
export const outboxKey = (bizId, userId) => `az_pos_outbox:${scope(bizId, userId)}`;
export const notRecordedKey = (bizId, userId) => `az_pos_not_recorded:${scope(bizId, userId)}`;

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

/** The outbox of one business and person. */
export function posOutbox(bizId, userId) {
  const queueKey = outboxKey(bizId, userId);
  const voidKey = notRecordedKey(bizId, userId);
  return {
    queued: () => readList(queueKey),
    notRecorded: () => readList(voidKey),
    /** Queues a sale. `receipt` is what the cashier was shown: { items, total, currency }. */
    enqueue(action, receipt) {
      const box = readList(queueKey);
      box.push({ ...action, receipt: receipt || null, id: crypto.randomUUID(), ts: Date.now(), status: 'PENDING', refusals: 0 });
      writeList(queueKey, box);
    },
    /** The cashier has seen that this sale was not recorded. */
    acknowledge(id) {
      writeList(voidKey, readList(voidKey).filter((s) => s.id !== id));
    },
    /**
     * Sends every queued sale with `send(payload)`. Returns
     * { synced, kept, voided: [sales that are now not recorded] }.
     */
    async sync(send) {
      const box = readList(queueKey);
      const kept = [];
      const voided = [];
      let synced = 0;
      for (const sale of box) {
        if (sale.type !== 'CREATE_ORDER') { kept.push(sale); continue; }
        try {
          await send(sale.payload);
          synced += 1;
        } catch (err) {
          if (isUnknownOutcome(err)) {
            kept.push({ ...sale, status: 'PENDING' });
            continue;
          }
          const refusals = (sale.refusals || 0) + 1;
          if (refusals < MAX_REFUSALS) {
            kept.push({ ...sale, status: 'REFUSED', refusals, lastReason: err?.message || null });
          } else {
            voided.push({ ...sale, status: 'NOT_RECORDED', refusals, lastReason: err?.message || null, voidedAt: Date.now() });
          }
        }
      }
      writeList(queueKey, kept);
      if (voided.length) writeList(voidKey, [...readList(voidKey), ...voided]);
      return { synced, kept: kept.length, voided };
    },
  };
}
