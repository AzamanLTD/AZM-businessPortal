import { beforeEach, describe, expect, it } from 'vitest';
import {
  LEGACY_OUTBOX_KEY, MAX_REFUSALS, dismissLegacySale, legacySales, notRecordedKey, outboxKey, posOutbox,
} from './posOutbox';

const refused = (message = 'POS settlement is not enabled.') => Object.assign(new Error(message), { statusCode: 409 });
const noAnswer = () => new Error('Failed to fetch'); // no statusCode: the outcome is unknown

beforeEach(() => { localStorage.clear(); });

describe('the till\'s offline queue', () => {
  it('belongs to one business and one person', () => {
    posOutbox('biz-1', 7).enqueue({ type: 'CREATE_ORDER', payload: { a: 1 } }, { items: [], total: 10, currency: 'GHS' });
    expect(posOutbox('biz-1', 7).queued()).toHaveLength(1);
    expect(posOutbox('biz-1', 8).queued()).toHaveLength(0);
    expect(posOutbox('biz-2', 7).queued()).toHaveLength(0);
    expect(outboxKey('biz-1', 7)).not.toBe(outboxKey('biz-1', 8));
    expect(localStorage.getItem('az_pos_outbox')).toBeNull();
  });

  it('a sale refused three times is kept as not recorded, with the server\'s words, never dropped', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'sale-1' } }, { items: [{ name: 'Kelewele', qty: 1, price: 25 }], total: 25, currency: 'GHS' });
    for (let i = 1; i < MAX_REFUSALS; i += 1) {
      const round = await box.sync(async () => { throw refused(); });
      expect(round.voided).toHaveLength(0);
      expect(box.queued()).toHaveLength(1);
    }
    const last = await box.sync(async () => { throw refused('POS settlement is not enabled.'); });
    expect(last.voided).toHaveLength(1);
    expect(box.queued()).toHaveLength(0);
    const [sale] = box.notRecorded();
    expect(sale).toMatchObject({ status: 'NOT_RECORDED', lastReason: 'POS settlement is not enabled.', receipt: { total: 25 } });
    expect(JSON.parse(localStorage.getItem(notRecordedKey('biz-1', 7)))).toHaveLength(1);
    box.acknowledge(sale.id);
    expect(box.notRecorded()).toHaveLength(0);
  });

  it('a request that got no answer is not a refusal: the sale stays queued', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: {} });
    for (let i = 0; i < MAX_REFUSALS + 2; i += 1) await box.sync(async () => { throw noAnswer(); });
    expect(box.queued()).toHaveLength(1);
    expect(box.notRecorded()).toHaveLength(0);
  });

  it('a sale the server takes leaves the queue', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: {} });
    const round = await box.sync(async () => ({ success: true }));
    expect(round.synced).toBe(1);
    expect(box.queued()).toHaveLength(0);
  });
});

/** A send the test answers by hand: { send, sending(n), answer(i), refuse(i) }. */
function heldSend() {
  const waiting = [];
  const send = () => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); });
  /** Resolves once the n-th sale is being sent. */
  const sending = async (n) => { while (waiting.length < n) await new Promise((r) => setTimeout(r, 0)); };
  return {
    send, sending,
    answer: (i) => waiting[i].resolve({ success: true }),
    refuse: (i) => waiting[i].reject(refused()),
  };
}

describe('the queue while a sync is running', () => {
  it('keeps a sale queued while a sync is sending, and takes off only what was sent', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'first' } });
    const held = heldSend();
    const round = box.sync(held.send);
    await held.sending(1);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'during' } }, { items: [], total: 12, currency: 'GHS' });
    held.answer(0);
    expect((await round).synced).toBe(1);
    expect(box.queued().map((s) => s.payload.k)).toEqual(['during']);
  });

  it('a refusal while a sale is queued keeps both: the refused one counted, the new one untouched', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'first' } });
    const held = heldSend();
    const round = box.sync(held.send);
    await held.sending(1);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'during' } });
    held.refuse(0);
    await round;
    const queued = box.queued();
    expect(queued.map((s) => s.payload.k)).toEqual(['first', 'during']);
    expect(queued[0]).toMatchObject({ status: 'REFUSED', refusals: 1 });
    expect(queued[1]).toMatchObject({ status: 'PENDING', refusals: 0 });
  });

  it('two syncs at once send each sale once', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'a' } });
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'b' } });
    const sent = [];
    const send = async (payload) => { sent.push(payload.k); await new Promise((r) => setTimeout(r, 5)); return { success: true }; };
    const [one, two] = await Promise.all([box.sync(send), box.sync(send)]);
    expect(sent).toEqual(['a', 'b']);
    expect(one.synced + two.synced).toBe(2);
    expect(box.queued()).toHaveLength(0);
  });
});

describe('sales queued before each queue had an owner', () => {
  const OLD = [
    { id: 'old-1', type: 'CREATE_ORDER', ts: Date.UTC(2026, 10, 20, 9, 30), status: 'PENDING',
      payload: { items: [{ productId: 'p1', qty: 2 }], paymentMethod: 'CASH', cashGiven: 50, idempotencyKey: 'k1', source: 'POS' } },
    { id: 'old-2', type: 'CREATE_ORDER', ts: Date.UTC(2026, 10, 20, 10, 0), status: 'FAILED', retryCount: 1,
      payload: { items: [{ productId: 'p2', qty: 1 }], paymentMethod: 'SPLIT', cashGiven: 10, azmAmount: 5, idempotencyKey: 'k2', source: 'POS' } },
  ];

  it('are read with what is known of them, and never sent', async () => {
    localStorage.setItem(LEGACY_OUTBOX_KEY, JSON.stringify(OLD));
    const old = legacySales();
    expect(old).toHaveLength(2);
    expect(old[0]).toMatchObject({ id: 'old-1', ts: OLD[0].ts, items: [{ productId: 'p1', qty: 2 }], paymentMethod: 'CASH', cashGiven: 50, azmAmount: null });
    expect(old[1]).toMatchObject({ cashGiven: 10, azmAmount: 5 });
    const sent = [];
    await posOutbox('biz-1', 7).sync(async (p) => { sent.push(p); });
    expect(sent).toEqual([]);
    expect(JSON.parse(localStorage.getItem(LEGACY_OUTBOX_KEY))).toHaveLength(2);
  });

  it('leave the device one at a time, when the cashier dismisses them', () => {
    localStorage.setItem(LEGACY_OUTBOX_KEY, JSON.stringify(OLD));
    dismissLegacySale('old-1');
    expect(legacySales().map((s) => s.id)).toEqual(['old-2']);
    dismissLegacySale('old-2');
    expect(legacySales()).toEqual([]);
    expect(localStorage.getItem(LEGACY_OUTBOX_KEY)).toBeNull();
  });

  it('a stored value that is not a list of sales is nothing to show', () => {
    localStorage.setItem(LEGACY_OUTBOX_KEY, '{"not":"a list"}');
    expect(legacySales()).toEqual([]);
    localStorage.setItem(LEGACY_OUTBOX_KEY, 'not json');
    expect(legacySales()).toEqual([]);
  });
});
